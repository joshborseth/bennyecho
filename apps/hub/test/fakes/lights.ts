import type { ServerWebSocket } from "bun";

const bulb = (name: string, address: string, color = true) => ({
  friendly_name: name,
  ieee_address: address,
  type: "Router",
  definition: {
    exposes: [{ type: "light", features: [{ name: "state" }, { name: "brightness" }, { name: "color_temp", value_min: 153, value_max: 454 }, ...(color ? [{ name: "color_xy" }] : [])] }],
  },
});

/** Zigbee2MQTT's WebSocket with Josh's kind of setup: two rooms, a closet that belongs to none, and presets. */
export class FakeLights {
  readonly frames: { topic: string; payload: Record<string, unknown>; at: number }[] = [];
  readonly on = new Set<string>();
  /** What each bulb shows besides on or off. */
  readonly shows = new Map<string, { brightness: number; color_temp?: number; color_mode?: string }>();
  /** Bulbs whose wall switch is off. */
  readonly dead = new Set<string>();
  devices = [
    { friendly_name: "Coordinator", ieee_address: "0x0", type: "Coordinator", definition: null },
    bulb("Desk", "0x1"),
    bulb("Bed", "0x2"),
    bulb("Closet", "0x3", false),
    bulb("Hall", "0x4", false),
  ];
  groups = [
    { friendly_name: "Bedroom", members: [{ ieee_address: "0x1" }, { ieee_address: "0x2" }] },
    { friendly_name: "Everywhere", members: [{ ieee_address: "0x1" }, { ieee_address: "0x2" }, { ieee_address: "0x4" }] },
  ];
  presets: unknown[] = [
    { name: "Sunset", color: { x: 0.5, y: 0.4 } },
    { name: "Reading", color_temp: 300 },
  ];
  private readonly sockets = new Set<ServerWebSocket<unknown>>();
  private readonly server;

  constructor() {
    this.server = Bun.serve<unknown>({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request, server) => (server.upgrade(request, { data: null }) ? undefined : new Response("no", { status: 400 })),
      websocket: {
        open: (socket) => {
          this.sockets.add(socket);
          const send = (topic: string, payload: unknown) => socket.send(JSON.stringify({ topic, payload }));
          send("bridge/state", { state: "online" });
          send("bridge/devices", this.devices);
          send("bridge/groups", this.groups);
          send("preset/list", this.presets);
          for (const { friendly_name: name } of this.devices.slice(1)) send(name, this.stateOf(name));
        },
        close: (socket) => void this.sockets.delete(socket),
        message: (_, data) => {
          const { topic, payload } = JSON.parse(String(data)) as { topic: string; payload: Record<string, unknown> };
          this.frames.push({ topic, payload, at: Date.now() });
          const target = topic === "preset/set" ? (payload["group"] ?? payload["light"]) : topic.replace(/\/set$/, "");
          const state = topic === "preset/set" ? "ON" : payload["state"];
          const members = this.groups.find((group) => group.friendly_name === target)?.members.map((member) => member.ieee_address);
          for (const { friendly_name: name, ieee_address: address } of this.devices) {
            if (name !== target && !members?.includes(address)) continue;
            if (this.dead.has(name)) continue;
            if (state === "ON") this.on.add(name);
            if (state === "OFF") this.on.delete(name);
            const { brightness, color_temp, color } = payload as { brightness?: number; color_temp?: number; color?: unknown };
            const before = this.shows.get(name) ?? { brightness: 254 };
            this.shows.set(name, {
              brightness: brightness ?? before.brightness,
              ...(color !== undefined ? { color_mode: "xy" } : color_temp !== undefined ? { color_mode: "color_temp", color_temp } : { color_mode: before.color_mode, color_temp: before.color_temp }),
            } as { brightness: number });
            this.publish(name, this.stateOf(name));
          }
        },
      },
    });
  }

  get url(): string {
    return `ws://127.0.0.1:${this.server.port}/api`;
  }
  private stateOf(name: string) {
    return { state: this.on.has(name) ? "ON" : "OFF", ...(this.shows.get(name) ?? { brightness: 254 }) };
  }
  /** Rooms with names like in a real home. */
  furnish(): void {
    this.devices = [
      { friendly_name: "Coordinator", ieee_address: "0x0", type: "Coordinator", definition: null },
      bulb("Bedroom Left", "0x1"), bulb("Bedroom Right", "0x2"), bulb("Living Room Shelf", "0x3"), bulb("Living Room Sofa", "0x4"), bulb("Kitchen Table", "0x5"), bulb("Kitchen Sink", "0x6", false), bulb("Closet", "0x7", false),
    ];
    const of = (...addresses: string[]) => addresses.map((address) => ({ ieee_address: address }));
    this.groups = [
      { friendly_name: "All Lights", members: of("0x1", "0x2", "0x3", "0x4", "0x5", "0x6") },
      { friendly_name: "Rest of the House", members: of("0x3", "0x4", "0x5", "0x6") },
      { friendly_name: "Bedroom", members: of("0x1", "0x2") },
      { friendly_name: "Living Room", members: of("0x3", "0x4") },
      { friendly_name: "Kitchen", members: of("0x5", "0x6") },
    ];
    this.presets = [{ name: "Rainbow", loop: {} }, { name: "Sunset", color: { x: 0.5, y: 0.4 } }, { name: "Reading", color_temp: 300 }];
  }
  publish(topic: string, payload: unknown): void {
    this.sockets.forEach((socket) => socket.send(JSON.stringify({ topic, payload })));
  }
  hangUp(): void {
    this.sockets.forEach((socket) => socket.close());
  }
  stop(): void {
    // Not awaited: Bun 1.3 never finishes this after hangUp().
    void this.server.stop(true);
  }
}
