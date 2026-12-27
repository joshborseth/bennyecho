import type { AgentReading, LightTarget, MusicList, Panel, PanelName, Tap } from "@benny/protocol";
import { z } from "zod";
import type { AgentWatcher } from "./agents.ts";
import { JOSHIFY, type Named, T3_CODE, THE_LIGHTS, trouble } from "./commands/command.ts";
import { type Action, type Gate, GateError } from "./gate.ts";
import { LIGHT_COLORS, type Lights } from "./lights.ts";
import { log, reason } from "./log.ts";
import { ServiceError } from "./mcp.ts";
import { collectionItem, type MusicPlayer, songItem, whyNotPlaying } from "./music.ts";
import type { T3 } from "./t3.ts";
import { oneLine, visible } from "./text.ts";
import { MAX_TIMER_SECONDS, type Timers } from "./timers.ts";
import type { Weather } from "./weather.ts";

const name = z.string().min(1).max(200);
const item = z.object({ kind: z.enum(["song", "album", "artist", "playlist", "my-playlist", "liked"]), id: name });
const output = z.enum(["tv", "echo"]);
const minutes = z.number().positive().max(MAX_TIMER_SECONDS / 60);
const ReadTap = z.discriminatedUnion("what", [
  z.object({ what: z.literal("music.search"), query: z.string().trim().min(1).max(150) }),
  z.object({ what: z.literal("music.browse"), list: z.enum(["playlists", "recent", "liked", "albums", "artists"]) }),
  z.object({ what: z.literal("music.look"), item }),
  z.object({ what: z.literal("music.play"), item, on: output.optional(), shuffle: z.boolean().optional() }),
  z.object({ what: z.literal("music.control"), action: z.enum(["play", "pause", "next", "previous"]) }),
  z.object({ what: z.literal("music.seek"), positionMs: z.number().min(0) }),
  z.object({ what: z.literal("music.volume"), percent: z.number().min(0).max(100) }),
  z.object({ what: z.literal("music.moveTo"), output }),
  z.object({ what: z.literal("music.skipTo"), entry: name }),
  z.object({
    what: z.literal("lights.set"),
    target: z.union([z.object({ all: z.literal(true) }), z.object({ room: name }), z.object({ lamp: name })]),
    on: z.boolean().optional(),
    brightness: z.number().min(0).max(100).optional(),
    kelvin: z.number().min(1000).max(10_000).optional(),
    color: z.enum(LIGHT_COLORS as [string, ...string[]]).optional(),
    look: name.optional(),
  }),
  z.object({ what: z.literal("timer.start"), minutes, label: z.string().max(60).optional() }),
  z.object({ what: z.enum(["timer.pause", "timer.resume", "timer.cancel"]), timer: name }),
  z.object({ what: z.literal("timer.add"), timer: name, minutes }),
  z.object({ what: z.literal("agent.read"), agent: name }),
  z.object({ what: z.literal("agent.answer"), agent: name, text: z.string().trim().min(1).max(450) }),
  z.object({ what: z.literal("agent.stop"), agent: name }),
]);
type ReadTap = z.infer<typeof ReadTap>;
// Every tap in the protocol has its rule above, or this doesn't compile.
({}) as Tap["what"] satisfies ReadTap["what"];

/** What a tap brings back besides "done". */
type Result = { readonly list?: MusicList; readonly agent?: AgentReading };

export interface PanelParts {
  readonly music: MusicPlayer;
  readonly lights: Lights;
  readonly timers: Timers;
  readonly watcher: AgentWatcher;
  readonly t3: T3;
  readonly weather: Weather;
  readonly gate: Gate;
  readonly config: { readonly waits: { readonly slider: number } };
}

/** A plain sentence for the screen about why a tap did nothing. */
class NotDone extends Error {}

const SERVICES: Record<string, Named> = { music: JOSHIFY, lights: THE_LIGHTS, agent: T3_CODE };

/**
 * The touch side of one screen: panels that are open, and what is tapped on them.
 * Nothing in here reads words. A tap runs the same functions as his voice does,
 * and what needs a yes goes to the same gate.
 */
export class Panels {
  private readonly open = new Map<PanelName, string>();
  private readonly sliders: Sliders;

  constructor(
    private readonly device: string,
    private readonly parts: PanelParts,
    private readonly on: {
      readonly panel: (panel: Panel) => void;
      readonly done: (id: string, result: ({ ok: true } & Result) | { ok: false; message: string }) => void;
      /** Reads the action out and opens the question about it. False when something else came in between. */
      readonly ask: (action: Action) => Promise<boolean>;
      /** Which panels are open is not the same any more. */
      readonly watching: () => void;
    },
  ) {
    this.sliders = new Sliders(parts.config.waits.slider);
  }

  shows(panel: PanelName): boolean {
    return this.open.has(panel);
  }

  show(panel: PanelName): void {
    this.open.set(panel, "");
    this.changed(panel);
    this.on.watching();
  }

  close(panel?: PanelName): void {
    if (panel === undefined) this.open.clear();
    else this.open.delete(panel);
    this.on.watching();
  }

  /** Sends an open panel again, if anything in it is different. */
  changed(name: PanelName): void {
    const last = this.open.get(name);
    if (last === undefined) return;
    const panel = this.read(name);
    const now = JSON.stringify(panel);
    if (now === last) return;
    this.open.set(name, now);
    this.on.panel(panel);
  }

  private read(panel: PanelName): Panel {
    const { music, lights, timers, watcher, weather } = this.parts;
    switch (panel) {
      case "music":
        return { panel, state: music.panel() };
      case "lights":
        return { panel, state: lights.panel() };
      case "timers":
        return { panel, state: { connection: "connected", timers: timers.list(this.device) } };
      case "agents":
        return { panel, state: watcher.panel() };
      case "weather":
        return { panel, state: weather.panel() };
    }
  }

  async tap(id: string, given: unknown): Promise<void> {
    const tap = ReadTap.safeParse(given);
    if (!tap.success) {
      log.warn("tap.unreadable");
      return this.on.done(id, { ok: false, message: "The hub doesn't understand that button." });
    }
    try {
      this.on.done(id, { ok: true, ...(await this.run(tap.data)) });
    } catch (error) {
      const service = SERVICES[tap.data.what.split(".")[0] ?? ""];
      log.info("tap.not_done", { what: tap.data.what, error: error instanceof ServiceError ? error.kind : reason(error) });
      const message = error instanceof NotDone || service === undefined ? (error as Error).message : trouble(error, service);
      this.on.done(id, { ok: false, message: oneLine(message, 200) });
    }
  }

  private async run(tap: ReadTap): Promise<Result> {
    const { music, timers, watcher } = this.parts;
    switch (tap.what) {
      case "music.search":
        return { list: await this.search(tap.query) };
      case "music.browse":
        return { list: await this.browse(tap.list) };
      case "music.look": {
        const { title, songs } = await music.songsIn(tap.item);
        return { list: { title: oneLine(title, 120), items: songs.map(songItem) } };
      }
      case "music.play": {
        const on = tap.on ?? music.usualOutput;
        orFail(whyNotPlaying(await music.play(tap.item, { on, shuffle: tap.shuffle }), on));
        return {};
      }
      case "music.control":
        orFail(whyNotPlaying(await music.control(tap.action === "play" ? "resume" : tap.action), "tv"));
        return {};
      case "music.seek":
        music.seek(tap.positionMs);
        return {};
      case "music.volume":
        await this.sliders.run("volume", () => music.setVolume(tap.percent));
        return {};
      case "music.moveTo":
        await music.moveTo(tap.output);
        return {};
      case "music.skipTo":
        music.skipTo(tap.entry);
        return {};

      case "lights.set":
        await this.setLights(tap);
        return {};

      case "timer.start":
        timers.start(this.device, tap.minutes * 60, oneLine(tap.label ?? "", 60) || null);
        return {};
      case "timer.pause":
        orFail(timers.pause(this.device, tap.timer) === null ? "That timer is already done." : null);
        return {};
      case "timer.resume":
        orFail(timers.unpause(this.device, tap.timer) === null ? "That timer is gone." : null);
        return {};
      case "timer.cancel":
        orFail(timers.cancel(this.device, tap.timer) ? null : "That timer is gone.");
        return {};
      case "timer.add":
        orFail(timers.add(this.device, tap.timer, tap.minutes * 60) === null ? "That timer is gone, or would get too long." : null);
        return {};

      case "agent.read":
        return { agent: await watcher.read(tap.agent) };
      case "agent.answer":
        await this.ask(await this.answerTo(tap.agent, tap.text));
        return {};
      case "agent.stop": {
        const { title, status } = await this.parts.t3.thread(tap.agent);
        orFail(status === "working" || status === "needs-you" ? null : "It isn't working on anything right now.");
        await this.ask({ kind: "agent.stop", threadId: tap.agent, title });
        return {};
      }
    }
  }

  /** The best few of every kind, side by side. One kind that fails doesn't take the others with it. */
  private async search(query: string): Promise<MusicList> {
    const { music } = this.parts;
    const [songs, artists, albums, playlists] = await Promise.allSettled([
      music.search("songs", query, 8),
      music.search("artists", query, 3),
      music.search("albums", query, 4),
      music.search("playlists", query, 4),
    ]);
    if (songs.status === "rejected" && artists.status === "rejected" && albums.status === "rejected") throw songs.reason;
    const of = (found: typeof songs) => (found.status === "fulfilled" ? found.value : { songs: [], collections: [] });
    return {
      title: oneLine(query, 120),
      items: [
        ...of(songs).songs.map(songItem),
        ...of(artists).collections.map((each) => collectionItem("artist", each)),
        ...of(albums).collections.map((each) => collectionItem("album", each)),
        ...of(playlists).collections.map((each) => collectionItem("playlist", each)),
      ],
    };
  }

  private async browse(list: Extract<Tap, { what: "music.browse" }>["list"]): Promise<MusicList> {
    const { music } = this.parts;
    if (list === "liked") return { title: "Liked songs", items: (await music.songsIn({ kind: "liked", id: "liked" })).songs.map(songItem) };
    const { playlists, recentlyPlayed, savedAlbums, followedArtists } = await music.library();
    switch (list) {
      case "playlists":
        return {
          title: "Playlists",
          items: [
            { kind: "liked", id: "liked", title: "Liked songs" },
            ...playlists.map(({ id, title, songCount }) => collectionItem("my-playlist", { id, title, detail: `${songCount} ${songCount === 1 ? "song" : "songs"}` })),
          ],
        };
      case "recent":
        return { title: "Played lately", items: recentlyPlayed.map(songItem) };
      case "albums":
        return { title: "Albums", items: savedAlbums.map(({ id, title, artists }) => collectionItem("album", { id, title, detail: artists })) };
      case "artists":
        return { title: "Artists", items: followedArtists.map(({ id, name }) => collectionItem("artist", { id, title: name, detail: "" })) };
    }
  }

  private async setLights({ target, on, brightness, kelvin, color, look }: Extract<ReadTap, { what: "lights.set" }>): Promise<void> {
    const { lights } = this.parts;
    const looks = [kelvin, color, look].filter((each) => each !== undefined).length;
    const isOff = on === false || brightness === 0;
    if (looks > 1 || (look !== undefined && brightness !== undefined) || (isOff && (looks > 0 || (brightness ?? 0) > 0))) throw new NotDone("Those don't go together.");
    const change = {
      ...whichLights(target),
      power: isOff ? ("off" as const) : on === true ? ("on" as const) : undefined,
      ...(isOff ? {} : { brightness, kelvin, color, preset: look }),
    };
    const set = () => lights.change(change);
    const lane = JSON.stringify(target);
    // A dragged slider sends more than bulbs can follow. Anything else goes at once, and ends the dragging.
    const slider = on === undefined && !isOff && color === undefined && look === undefined ? `${lane} ${kelvin === undefined ? "brightness" : "white"}` : null;
    if (slider === null) ["brightness", "white"].forEach((each) => this.sliders.drop(`${lane} ${each}`));
    const result = await (slider === null ? set() : this.sliders.run(slider, set));
    orFail(result !== null && result.answered === 0 ? (result.of === 1 ? "That lamp isn't answering." : "Those lamps aren't answering.") : null);
  }

  /** The same words go to its question if it has one, and otherwise to the agent as a message. */
  private async answerTo(threadId: string, text: string): Promise<Action> {
    const { title, questions, needsApproval } = await this.parts.t3.thread(threadId);
    const message = visible(text).replace(/\s+/g, " ").trim();
    if (needsApproval) throw new NotDone("It waits for a permission. That can only be given in T3 Code.");
    const [question] = questions;
    if (question === undefined) return { kind: "agent.reply", threadId, title, message };
    if (questions.length > 1) throw new NotDone("It asks several things at once. Those can only be answered in T3 Code.");
    const choice = question.options.find((option) => option.label.toLowerCase() === message.toLowerCase());
    if (choice === undefined && !question.takesOwnWords) throw new NotDone("It only takes one of its own choices.");
    return { kind: "agent.answer", threadId, title, requestId: question.requestId, questionId: question.id, question: question.text, message: choice?.label ?? message };
  }

  private async ask(action: Action): Promise<void> {
    if (this.parts.gate.waiting(this.device) !== undefined) throw new NotDone("Answer the other question first.");
    try {
      orFail((await this.on.ask(action)) ? null : "Something else came in between. Try it again.");
    } catch (error) {
      if (error instanceof GateError) throw new NotDone("I can't read that out, so I can't ask about it. Use fewer words, and no links, code or emoji.");
      throw error;
    }
  }
}

const orFail = (why: string | null): void => {
  if (why !== null) throw new NotDone(why);
};

const whichLights = (target: LightTarget): { targets: string[] | null; kind?: "light" | "group" } =>
  "all" in target ? { targets: null } : "room" in target ? { targets: [target.room], kind: "group" } : { targets: [target.lamp], kind: "light" };

/** Runs the first at once and then, after each pause, only the newest. One that was overtaken ends as the newest does. */
class Sliders {
  private readonly lanes = new Map<string, { run: () => Promise<unknown>; readonly waiting: ((result: Promise<never>) => void)[] } | null>();

  constructor(private readonly pauseMs: number) {}

  /** Null when it was dropped. */
  run<T>(lane: string, work: () => Promise<T>): Promise<T | null> {
    const next = this.lanes.get(lane);
    if (next === undefined) {
      this.lanes.set(lane, null);
      setTimeout(() => this.goOn(lane), this.pauseMs);
      return work();
    }
    return new Promise((resolve) => {
      this.lanes.set(lane, { run: work, waiting: [...(next?.waiting ?? []), resolve as (result: Promise<never>) => void] });
    });
  }

  drop(lane: string): void {
    const next = this.lanes.get(lane);
    if (next == null) return;
    this.lanes.set(lane, null);
    next.waiting.forEach((settle) => settle(Promise.resolve(null) as Promise<never>));
  }

  private goOn(lane: string): void {
    const next = this.lanes.get(lane);
    if (next == null) return void this.lanes.delete(lane);
    this.lanes.set(lane, null);
    setTimeout(() => this.goOn(lane), this.pauseMs);
    const result = next.run() as Promise<never>;
    next.waiting.forEach((settle) => settle(result));
  }
}
