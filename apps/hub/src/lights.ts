import type { Lamp, LampWhite, LightRoom, LightsPanel } from "@benny/protocol";
import { z } from "zod";
import { log } from "./log.ts";
import { ServiceError } from "./mcp.ts";

/**
 * Josh's bulbs, over Zigbee2MQTT's own WebSocket, the same one his lights app
 * uses. That socket takes any command, including ones that rename or remove
 * bulbs, so this file only ever builds three kinds of frame, and only for lights,
 * groups and presets Zigbee2MQTT itself reported.
 *
 * The command rules come from his app's docs/migration-plan.md, "Rules for
 * commands to the bulbs": off is exactly {"state":"OFF"}, no transition ever,
 * color as x and y, and on and off go out twice.
 */
const Device = z.object({
  friendly_name: z.string(),
  ieee_address: z.string(),
  definition: z
    .object({
      exposes: z.array(
        z.object({ type: z.string(), features: z.array(z.object({ name: z.string().optional(), value_min: z.number().optional(), value_max: z.number().optional() }).loose()).optional() }).loose(),
      ),
    })
    .loose()
    .nullish(),
});
const Group = z.object({ friendly_name: z.string(), members: z.array(z.object({ ieee_address: z.string() })) });
const Preset = z.object({
  name: z.string(),
  color: z.unknown().optional(),
  color_temp: z.number().nullish(),
  loop: z.unknown().optional(),
});
const LightState = z.object({
  state: z.enum(["ON", "OFF"]),
  brightness: z.number().optional(),
  color_temp: z.number().nullish(),
  color_mode: z.string().nullish(),
});
const Frame = z.object({ topic: z.string(), payload: z.unknown() });

interface Bulb {
  readonly name: string;
  readonly address: string;
  readonly color: boolean;
  /** The mireds it can show, when it can change its white. */
  readonly white: { readonly min: number; readonly max: number } | null;
}
interface Target {
  readonly name: string;
  readonly kind: "light" | "group";
  readonly bulbs: readonly Bulb[];
}

const COLORS: Record<string, string> = {
  red: "#ff0000", orange: "#ff7a00", amber: "#ffb000", yellow: "#ffe000", lime: "#a0ff00", green: "#00ff00",
  teal: "#00ffb0", cyan: "#00ffff", blue: "#0000ff", indigo: "#4b00ff", purple: "#a000ff", violet: "#8000ff",
  magenta: "#ff00ff", pink: "#ff4fa0",
};
/** Bulbs count in mireds, a million divided by kelvin. This is what they do when they don't say. */
const MIREDS = { min: 153, max: 500 };
const flip = (mireds: number): number => Math.round(1_000_000 / mireds);
/** Mireds. */
const WHITES: Record<string, number> = { warm: 400, neutral: 285, cool: 182 };
export const LIGHT_COLORS = [...Object.keys(COLORS), ...Object.keys(WHITES).map((white) => `${white} white`)];

/** The closet bulb is in no group, but goes on and off with any group that holds the whole bedroom. */
const FOLLOWERS: readonly { readonly bulb: string; readonly room: string }[] = [{ bulb: "Closet", room: "Bedroom" }];

const RESERVED = new Set(["bridge", "preset", "coordinator"]);
const COLOR_SETTLE = 3;
/** One command makes every bulb in a group report. Those are shown together. */
const GATHER_MS = 40;

export const toXy = (hex: string): { x: number; y: number } => {
  const channel = (start: number) => Number.parseInt(hex.slice(start, start + 2), 16) / 255;
  const [red, green, blue] = [channel(1), channel(3), channel(5)];
  const X = red * 0.664511 + green * 0.154324 + blue * 0.162028;
  const Y = red * 0.283881 + green * 0.668433 + blue * 0.047685;
  const Z = red * 0.000088 + green * 0.07231 + blue * 0.986039;
  const total = X + Y + Z || 1;
  return { x: Math.round((X / total) * 10_000) / 10_000, y: Math.round((Y / total) * 10_000) / 10_000 };
};

export interface LightChange {
  readonly target: string;
  readonly power?: "on" | "off" | undefined;
  readonly brightness?: number | undefined;
  readonly kelvin?: number | undefined;
  readonly color?: string | undefined;
  readonly preset?: string | undefined;
}

/** One change to several lights or groups at once, or with null to all of them. */
export interface ManyLightChange extends Omit<LightChange, "target"> {
  readonly targets: readonly string[] | null;
  /** When a lamp and a room share a name: which one is meant. A room, if this is left out. */
  readonly kind?: "light" | "group" | undefined;
}

export class Lights {
  private socket: WebSocket | null = null;
  private stopped = false;
  private online = false;
  private bulbs: Bulb[] = [];
  private groups: Target[] = [];
  private presets: z.infer<typeof Preset>[] = [];
  private readonly states = new Map<string, z.infer<typeof LightState>>();
  private readonly listeners = new Set<() => void>();
  /** Repeats still to come, by the bulbs they touch. A newer command to a shared bulb cancels them. */
  private readonly repeats = new Set<{ readonly power: "ON" | "OFF" | undefined; readonly addresses: Set<string>; readonly timers: ReturnType<typeof setTimeout>[] }>();
  private gathering: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly url: string | null,
    private readonly waits: { readonly lightRepeat: number; readonly lightReport: number; readonly reconnect: number },
    private readonly changed: () => void = () => {},
  ) {}

  get isSetUp(): boolean {
    return this.url !== null;
  }

  start(): void {
    if (this.url === null || this.stopped) return;
    const socket = new WebSocket(this.url);
    this.socket = socket;
    socket.addEventListener("message", ({ data }) => typeof data === "string" && this.receive(data));
    socket.addEventListener("close", () => {
      if (this.socket === socket) this.socket = null;
      this.online = false;
      // Never replay a command later: it would hit the bulbs long after he asked.
      this.cancelRepeats();
      this.tell();
      if (!this.stopped) setTimeout(() => this.start(), this.waits.reconnect).unref?.();
    });
    socket.addEventListener("error", () => log.warn("lights.unreachable"));
  }

  stop(): void {
    this.stopped = true;
    if (this.gathering !== null) clearTimeout(this.gathering);
    this.cancelRepeats();
    this.socket?.close();
  }

  get names(): string[] {
    return [...this.groups, ...this.bulbs, ...this.presets].map(({ name }) => name);
  }

  list(): { lights: { name: string; on: boolean | null; brightness: number | null }[]; groups: { name: string; lights: string[] }[]; presets: string[] } {
    this.ready();
    return {
      lights: this.bulbs.map(({ name }) => {
        const state = this.states.get(name);
        return {
          name,
          on: state === undefined ? null : state.state === "ON",
          brightness: state?.brightness === undefined ? null : Math.round((state.brightness / 254) * 100),
        };
      }),
      groups: this.groups.map((group) => ({ name: group.name, lights: group.bulbs.map((bulb) => bulb.name) })),
      presets: this.presets.map((preset) => preset.name),
    };
  }

  /** Everything about the lights, for the screen. */
  panel(): LightsPanel {
    const lampOf = (bulb: Bulb): Lamp => {
      const state = this.states.get(bulb.name);
      const white = this.whiteOf([bulb]);
      return {
        name: bulb.name,
        on: state === undefined ? null : state.state === "ON",
        brightness: state?.brightness === undefined ? null : percent(state.brightness),
        ...(white === undefined ? {} : { white }),
        color: bulb.color,
      };
    };
    const groupOf = (bulbs: readonly Bulb[]) => {
      const lit = this.litOf(bulbs);
      const white = this.whiteOf(bulbs);
      return { lit: lit.length, of: bulbs.length, brightness: this.brightnessOf(bulbs), ...(white === undefined ? {} : { white }), color: bulbs.some((bulb) => bulb.color) };
    };
    const all = this.everything().flatMap((target) => target.bulbs);
    const isConnected = this.isConnected;
    return {
      ...(this.url === null || (isConnected && this.bulbs.length === 0)
        ? { connection: "not-connected" as const, message: this.url === null ? "No lights are connected yet." : "The lights are reachable, but no lamp is paired yet." }
        : isConnected
          ? { connection: "connected" as const }
          : { connection: "unreachable" as const, message: "The lights aren't answering right now." }),
      all: all.length === 0 ? null : groupOf(all),
      rooms: this.rooms().map((room): LightRoom => ({ name: room.name, lamps: room.bulbs.map((bulb) => bulb.name), ...groupOf(room.bulbs) })),
      lamps: this.bulbs.map(lampOf),
      colors: LIGHT_COLORS,
      looks: this.presets.map((preset) => preset.name),
    };
  }

  /** Percent, the average of those that are on, or null when none is. */
  private brightnessOf(bulbs: readonly Bulb[]): number | null {
    const levels = this.litOf(bulbs).flatMap((bulb) => this.states.get(bulb.name)?.brightness ?? []);
    return levels.length === 0 ? null : percent(levels.reduce((sum, level) => sum + level, 0) / levels.length);
  }

  private whiteOf(bulbs: readonly Bulb[]): LampWhite | undefined {
    const ranges = bulbs.flatMap((bulb) => bulb.white ?? []);
    if (ranges.length === 0) return undefined;
    const shown = this.litOf(bulbs).flatMap((bulb) => {
      const state = this.states.get(bulb.name);
      return bulb.white === null || state?.color_temp == null || (state.color_mode ?? "color_temp") !== "color_temp" ? [] : [state.color_temp];
    });
    return {
      min: flip(Math.max(...ranges.map(({ max }) => max))),
      max: flip(Math.min(...ranges.map(({ min }) => min))),
      now: shown.length === 0 ? null : flip(shown.reduce((sum, mireds) => sum + mireds, 0) / shown.length),
    };
  }

  private litOf(bulbs: readonly Bulb[]): Bulb[] {
    return bulbs.filter((bulb) => this.states.get(bulb.name)?.state === "ON");
  }

  /** The group that holds every other one, as "All Lights" does. A bulb in no group, like the closet's, isn't part of it. Without one, each bulb. */
  private everything(): Target[] {
    const grouped = new Set(this.groups.flatMap((group) => group.bulbs.map((bulb) => bulb.address)));
    const whole = this.groups.find((group) => group.bulbs.length > 0 && group.bulbs.length === grouped.size);
    return whole === undefined ? this.bulbs.map(single) : [whole];
  }

  /** Groups with bulbs that don't hold another whole group: rooms, and not "All Lights" or "Rest of the House". */
  private rooms(): Target[] {
    const full = this.groups.filter((group) => group.bulbs.length > 0);
    const holds = (big: Target, small: Target) => small.bulbs.length < big.bulbs.length && small.bulbs.every((bulb) => big.bulbs.includes(bulb));
    return full.filter((group) => !full.some((other) => holds(group, other)));
  }

  /** Every name a change can go to. An empty group counts as the bulbs named after it, as in Josh's lights app. */
  targets(): { readonly name: string; readonly kind: "light" | "group"; readonly bulbs: readonly string[]; readonly isEverything: boolean }[] {
    this.ready();
    const everything = this.everything();
    const named = [...this.groups, ...this.bulbs.map(single)];
    return named.map((target) => ({
      name: target.name,
      kind: target.kind,
      bulbs: (target.bulbs.length > 0 ? target.bulbs : this.bulbs.filter((bulb) => bulb.name.toLowerCase().startsWith(`${target.name.toLowerCase()} `))).map((bulb) => bulb.name),
      isEverything: everything.length === 1 && everything[0] === target,
    }));
  }

  /** Brightness of what is on there, in percent. Null when all of it is off. */
  brightness(targets: readonly string[] | null): number | null {
    return this.brightnessOf(this.resolve(targets).flatMap((target) => target.bulbs));
  }

  /**
   * One change to several at once, for his rules and for the screen. A brightness or
   * color goes to the bulbs that are on, and to all of them only when none is, so
   * dimming the lights doesn't light up the rooms that were dark.
   */
  async change({ targets, kind, ...change }: ManyLightChange): Promise<{ readonly answered: number; readonly of: number }> {
    this.ready();
    let found = this.resolve(targets, kind);
    if (change.power === undefined && change.preset === undefined) {
      const bulbs = [...new Set(found.flatMap((target) => target.bulbs))];
      const lit = this.litOf(bulbs);
      if (lit.length > 0 && lit.length < bulbs.length) found = found.flatMap((target) => (target.bulbs.every((bulb) => lit.includes(bulb)) ? [target] : this.litOf(target.bulbs).map(single)));
    }
    const results = await Promise.allSettled(found.map((target) => this.apply(target, change)));
    const done = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
    const [failed] = results.flatMap((result) => (result.status === "rejected" ? [result.reason as unknown] : []));
    // A bulb without colors stays as it is, as long as another one could follow.
    if (done.length === 0) throw failed ?? new ServiceError("There are no lights there.", "refused");
    return { answered: done.reduce((sum, each) => sum + each.answered, 0), of: done.reduce((sum, each) => sum + each.of, 0) };
  }

  private resolve(names: readonly string[] | null, kind?: "light" | "group"): Target[] {
    if (names === null) return this.everything();
    return names.flatMap((name) => {
      if (kind === "light") return this.bulbs.filter((bulb) => bulb.name === name).map(single);
      const group = this.groups.find((each) => each.name === name && each.bulbs.length === 0);
      const named = group === undefined ? [] : this.bulbs.filter((bulb) => bulb.name.toLowerCase().startsWith(`${name.toLowerCase()} `));
      return named.length > 0 ? named.map(single) : [this.find(name)];
    });
  }

  /** One change to one light or group, for Claude. */
  async set(change: LightChange): Promise<{ target: string; sent: true; reported: string }> {
    this.ready();
    const target = this.find(change.target);
    const { answered, of } = await this.apply(target, change);
    return { target: target.name, sent: true, reported: `${answered} of ${of} ${change.power === "off" ? "off" : "on"}` };
  }

  private async apply(target: Target, change: Omit<LightChange, "target">): Promise<{ answered: number; of: number }> {
    const preset = change.preset === undefined ? null : this.findPreset(change.preset, target);
    const color = change.color !== undefined ? this.readColor(change.color, target) : change.kelvin !== undefined ? this.readKelvin(change.kelvin, target) : null;
    if (change.power === undefined && change.brightness === undefined && preset === null && color === null) {
      throw new ServiceError("Say what to change: power, brightness, color or preset.", "refused");
    }
    if (change.power === "off" && (change.brightness !== undefined || preset !== null || color !== null)) {
      throw new ServiceError("Off can't come with a brightness, color or preset.", "refused");
    }
    this.cancelRepeats(new Set(target.bulbs.map((bulb) => bulb.address)));
    const wereOff = target.bulbs.some((bulb) => this.states.get(bulb.name)?.state !== "ON");
    if (preset !== null) {
      this.send("preset/set", { name: preset, [target.kind]: target.name });
    } else {
      const power = change.power ?? "on";
      const isOnlyPower = change.brightness === undefined && color === null;
      if (isOnlyPower) this.sendPower(target, power === "on" ? "ON" : "OFF");
      else {
        const brightness = change.brightness === undefined ? {} : { brightness: Math.max(1, Math.round((change.brightness / 100) * 254)) };
        if (change.brightness !== undefined || wereOff) this.send(`${target.name}/set`, { state: "ON", ...brightness });
        if (color !== null) {
          this.send(`${target.name}/set`, color);
          // Bulbs can drop a color that arrives while they fade on.
          if (wereOff) this.repeat(target, () => this.send(`${target.name}/set`, color), [COLOR_SETTLE, COLOR_SETTLE * 2]);
        }
      }
    }
    return { answered: await this.report(target, change.power === "off" ? "OFF" : "ON"), of: target.bulbs.length };
  }

  private sendPower(target: Target, state: "ON" | "OFF"): void {
    const names = [target.name, ...this.followers(target)];
    const send = () => names.forEach((name) => this.send(`${name}/set`, { state }));
    send();
    this.repeat(target, send, [1], state);
  }

  private followers(target: Target): string[] {
    if (target.kind === "light") return [];
    const held = new Set(target.bulbs.map((bulb) => bulb.address));
    return FOLLOWERS.filter(({ bulb, room }) => {
      const inRoom = this.groups.find((group) => group.name === room)?.bulbs ?? [];
      return (
        this.bulbs.some(({ name, address }) => name === bulb && !held.has(address)) &&
        inRoom.length > 0 &&
        inRoom.every(({ address }) => held.has(address))
      );
    }).map(({ bulb }) => bulb);
  }

  private repeat(target: Target, run: () => void, after: number[], power?: "ON" | "OFF"): void {
    const entry = { power, addresses: new Set(target.bulbs.map((bulb) => bulb.address)), timers: [] as ReturnType<typeof setTimeout>[] };
    after.forEach((times, index) =>
      entry.timers.push(
        setTimeout(() => {
          if (index === after.length - 1) this.repeats.delete(entry);
          if (this.socket?.readyState === WebSocket.OPEN) run();
        }, times * this.waits.lightRepeat),
      ),
    );
    this.repeats.add(entry);
  }

  private cancelRepeats(addresses?: Set<string>): void {
    for (const entry of this.repeats) {
      if (addresses !== undefined && ![...entry.addresses].some((address) => addresses.has(address))) continue;
      entry.timers.forEach(clearTimeout);
      this.repeats.delete(entry);
    }
  }

  /** A bulb that had done as told and then changed was switched by someone else, such as at the wall. Repeating would undo that. */
  private switchedElsewhere(name: string, before: string | undefined): void {
    const address = this.bulbs.find((bulb) => bulb.name === name)?.address;
    for (const { power, addresses } of this.repeats) if (address !== undefined && power !== undefined && power === before && addresses.has(address)) this.cancelRepeats(addresses);
  }

  /** What the bulbs say, not what was asked of them. */
  private async report(target: Target, wanted: "ON" | "OFF"): Promise<number> {
    const lit = () => target.bulbs.filter((bulb) => this.states.get(bulb.name)?.state === wanted).length;
    if (lit() < target.bulbs.length) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          this.listeners.delete(check);
          resolve();
        };
        const check = () => lit() === target.bulbs.length && done();
        const timer = setTimeout(done, this.waits.lightReport);
        this.listeners.add(check);
      });
    }
    return lit();
  }

  private get isConnected(): boolean {
    return this.socket?.readyState === WebSocket.OPEN && this.online;
  }

  private ready(): void {
    if (this.url === null) throw new ServiceError("The lights aren't set up yet.", "refused");
    if (!this.isConnected) throw new ServiceError("The lights can't be reached right now.", "unreachable");
  }

  private find(name: string): Target {
    const lights = this.bulbs.map(single);
    const same = (target: Target) => target.name.toLowerCase() === name.trim().toLowerCase();
    // A room's group usually shares its name with nothing, but a group wins if it does.
    const found = this.groups.find(same) ?? lights.find(same);
    if (found === undefined) {
      throw new ServiceError(`No light or group has that name. There are: ${[...this.groups, ...lights].map((target) => target.name).join(", ")}.`, "refused");
    }
    if (found.bulbs.length === 0) throw new ServiceError(`${found.name} has no bulbs in it.`, "refused");
    return found;
  }

  private findPreset(name: string, target: Target): string {
    const preset = this.presets.find((candidate) => candidate.name.toLowerCase() === name.trim().toLowerCase());
    if (preset === undefined) throw new ServiceError(`No preset has that name. There are: ${this.presets.map((each) => each.name).join(", ")}.`, "refused");
    const needsColor = preset.loop != null || preset.color != null;
    if (!target.bulbs.some((bulb) => (needsColor ? bulb.color : bulb.white !== null))) throw new ServiceError(`${target.name} can't show ${preset.name}.`, "refused");
    return preset.name;
  }

  private readColor(name: string, target: Target): Record<string, unknown> {
    const key = name.trim().toLowerCase();
    const white = WHITES[key.replace(/ white$/, "")];
    if (white !== undefined) {
      if (!target.bulbs.some((bulb) => bulb.white !== null)) throw new ServiceError(`${target.name} can't change its white.`, "refused");
      return { color_temp: white };
    }
    const hex = Object.hasOwn(COLORS, key) ? COLORS[key] : undefined;
    if (hex === undefined) throw new ServiceError(`Colors are: ${LIGHT_COLORS.join(", ")}.`, "refused");
    if (!target.bulbs.some((bulb) => bulb.color)) throw new ServiceError(`${target.name} can't show colors.`, "refused");
    return { color: toXy(hex) };
  }

  private readKelvin(kelvin: number, target: Target): Record<string, unknown> {
    const white = this.whiteOf(target.bulbs);
    if (white === undefined) throw new ServiceError(`${target.name} can't change its white.`, "refused");
    return { color_temp: flip(Math.min(white.max, Math.max(white.min, kelvin))) };
  }

  /** Says once that something changed, shortly after the last of it. */
  private tell(): void {
    if (this.gathering !== null || this.stopped) return;
    this.gathering = setTimeout(() => {
      this.gathering = null;
      this.changed();
    }, GATHER_MS);
  }

  private send(topic: string, payload: Record<string, unknown>): void {
    if (this.socket?.readyState !== WebSocket.OPEN) throw new ServiceError("The lights can't be reached right now.", "unreachable");
    this.socket.send(JSON.stringify({ topic, payload }));
  }

  private receive(text: string): void {
    let frame: z.infer<typeof Frame>;
    try {
      frame = Frame.parse(JSON.parse(text));
    } catch {
      return;
    }
    const { topic, payload } = frame;
    if (topic === "bridge/state") this.online = z.object({ state: z.literal("online") }).safeParse(payload).success;
    else if (topic === "bridge/devices") {
      this.bulbs = readAll(Device, payload).flatMap((device) => {
        const light = device.definition?.exposes.find((expose) => expose.type === "light");
        if (light === undefined || !isUsableName(device.friendly_name)) return [];
        const features = new Set(light.features?.map((feature) => feature.name));
        const white = light.features?.find((feature) => feature.name === "color_temp");
        return [
          {
            name: device.friendly_name,
            address: device.ieee_address,
            color: features.has("color_xy") || features.has("color_hs"),
            white: white === undefined ? null : { min: white.value_min ?? MIREDS.min, max: white.value_max ?? MIREDS.max },
          },
        ];
      });
      this.regroup();
    } else if (topic === "bridge/groups") {
      this.rawGroups = readAll(Group, payload);
      this.regroup();
    } else if (topic === "preset/list") this.presets = readAll(Preset, payload);
    else if (!topic.includes("/")) {
      const state = LightState.safeParse(payload);
      if (state.success) {
        const before = this.states.get(topic)?.state;
        this.states.set(topic, state.data);
        if (before !== state.data.state) this.switchedElsewhere(topic, before);
      }
    }
    this.listeners.forEach((listener) => listener());
    this.tell();
  }

  private rawGroups: z.infer<typeof Group>[] = [];
  private regroup(): void {
    this.groups = this.rawGroups
      .filter((group) => isUsableName(group.friendly_name))
      .map((group) => ({
        name: group.friendly_name,
        kind: "group",
        bulbs: group.members.flatMap((member) => this.bulbs.find((bulb) => bulb.address === member.ieee_address) ?? []),
      }));
  }
}

const single = (bulb: Bulb): Target => ({ name: bulb.name, kind: "light", bulbs: [bulb] });
const percent = (level: number): number => Math.max(1, Math.round((level / 254) * 100));

const readAll = <T>(schema: z.ZodType<T>, payload: unknown): T[] =>
  Array.isArray(payload)
    ? payload.flatMap((item) => {
        const read = schema.safeParse(item);
        return read.success ? [read.data] : [];
      })
    : [];

/** A name goes into a topic, so it must not be able to change which topic that is. */
const isUsableName = (name: string): boolean => name.length > 0 && !/[/#+]/.test(name) && !RESERVED.has(name.toLowerCase());
