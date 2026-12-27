import { z } from "zod";
import { log } from "./log.ts";
import { oneLine } from "./text.ts";

/**
 * Joshify's own playback session, which the TV and every phone in the house
 * share: a WebSocket at /session, open to devices at home without a sign-in.
 * The hub joins it as a device called Benny. That gives it the queue, the exact
 * position and seeking, which the agent tools don't have, and lets the Echo be a
 * place to play. The messages are in Joshify's packages/shared/src/session.ts.
 */
const Track = z.object({
  videoId: z.string(),
  title: z.string(),
  artists: z.string(),
  album: z.string().nullable(),
  durationSeconds: z.number().nullable(),
  artworkUrl: z.string().nullable(),
});
export type Track = z.infer<typeof Track>;
const Device = z.object({ id: z.string(), name: z.string(), kind: z.string(), online: z.boolean(), waking: z.boolean(), poweredOn: z.boolean().nullable(), volume: z.number().nullable() });
const State = z.object({
  devices: z.array(Device),
  activeDeviceId: z.string().nullable(),
  queue: z.array(z.object({ entryId: z.string(), track: Track })),
  currentEntryId: z.string().nullable(),
  playing: z.boolean(),
  positionSeconds: z.number(),
  positionAt: z.number(),
  seekSeq: z.number(),
});
export type JoshifyState = z.infer<typeof State>;
const FromJoshify = z.discriminatedUnion("_tag", [
  z.object({ _tag: z.literal("State"), state: State, serverNow: z.number() }),
  z.object({ _tag: z.literal("Notice"), message: z.string() }),
  z.object({ _tag: z.literal("SetVolume"), level: z.number() }),
]);

type ToJoshify =
  | { _tag: "Transfer" | "Wake"; deviceId: string }
  | { _tag: "PlayQueue"; tracks: Track[]; startIndex: number; playingFrom: null; shuffle: boolean }
  | { _tag: "Seek"; positionSeconds: number }
  | { _tag: "SkipTo"; entryId: string }
  | { _tag: "Pause" }
  | { _tag: "Progress"; entryId: string; positionSeconds: number; playing: boolean }
  | { _tag: "TrackEnded"; entryId: string }
  | { _tag: "TrackFailed"; entryId: string; message: string }
  | { _tag: "Volume"; level: number };

/** The hub's name in Joshify's list of devices. */
export const BENNY = "benny";

export class JoshifyLink {
  state: JoshifyState | null = null;
  private socket: WebSocket | null = null;
  private watching = false;
  /** Joshify's clock minus this one. */
  private ahead = 0;
  /** What the Echo was doing, for Joshify to pick up after a break in the line. */
  playing: { entryId: string; positionSeconds: number; playing: boolean } | null = null;

  constructor(
    private readonly url: string,
    private readonly reconnectMs: number,
    private readonly on: { changed: () => void; notice: (message: string) => void; volume: (percent: number) => void; joined: () => void },
  ) {}

  /** Where the songs themselves come from. */
  get audioOrigin(): string {
    return new URL(this.url.replace(/^ws/, "http")).origin;
  }

  watch(on: boolean): void {
    if (on === this.watching) return;
    this.watching = on;
    if (on) this.connect();
    else this.socket?.close();
  }

  send(...messages: ToJoshify[]): boolean {
    const { socket } = this;
    if (socket?.readyState !== WebSocket.OPEN || this.state === null) return false;
    messages.forEach((message) => socket.send(JSON.stringify(message)));
    return true;
  }

  /** Where the song is now, in seconds. */
  get position(): number {
    const { state } = this;
    if (state === null) return 0;
    return state.playing ? state.positionSeconds + Math.max(0, Date.now() + this.ahead - state.positionAt) / 1000 : state.positionSeconds;
  }

  private connect(): void {
    if (!this.watching || this.socket !== null) return;
    const socket = new WebSocket(this.url);
    this.socket = socket;
    socket.addEventListener("open", () => {
      const player = this.playing === null ? null : { ...this.playing, playingSetHere: false, seekSeq: this.state?.seekSeq ?? 0 };
      socket.send(JSON.stringify({ _tag: "Hello", deviceId: BENNY, name: "Benny", kind: "Web", player }));
    });
    socket.addEventListener("message", ({ data }) => typeof data === "string" && this.receive(data));
    socket.addEventListener("error", () => log.warn("joshify.session_unreachable"));
    socket.addEventListener("close", () => {
      this.socket = null;
      this.state = null;
      this.on.changed();
      if (this.watching) setTimeout(() => this.connect(), this.reconnectMs).unref?.();
    });
  }

  private receive(text: string): void {
    let message: z.infer<typeof FromJoshify>;
    try {
      message = FromJoshify.parse(JSON.parse(text));
    } catch {
      return log.warn("joshify.session_unreadable");
    }
    if (message._tag === "Notice") return this.on.notice(oneLine(message.message, 200));
    if (message._tag === "SetVolume") return this.on.volume(Math.round(Math.min(1, Math.max(0, message.level)) * 100));
    const isFirst = this.state === null;
    this.state = message.state;
    this.ahead = message.serverNow - Date.now();
    if (isFirst) this.on.joined();
    this.on.changed();
  }
}
