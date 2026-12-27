import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DeviceMessage, HubMessage, Panel, PanelName, Tap } from "@benny/protocol";
import type { Config, Waits } from "../src/config.ts";
import { type Hub, startHub } from "../src/hub.ts";
import { silenceLogs } from "../src/log.ts";
import { FakeClaude } from "./fakes/claude.ts";
import { CATALOG, FakeJoshify } from "./fakes/joshify.ts";
import { FakeLights } from "./fakes/lights.ts";
import { FakeT3 } from "./fakes/t3.ts";
import { FakeVoice, type Spoken, speech } from "./fakes/voice.ts";
import { FakeWeather } from "./fakes/weather.ts";

if (process.env["SHOW_LOGS"] === undefined) silenceLogs();

export const TOKEN = "a-device-token-only-for-tests";
export const FAST: Waits = {
  hello: 200, answer: 3_000, answerPerLetter: 0, minYesConfidence: 0.6, answerSettle: 0, ring: 400, conversation: 60_000,
  newsAfterQuiet: 40, slowTool: 5_000, speak: 1_000, transcribe: 1_000, musicPoll: 30, agentsPoll: 30, lightRepeat: 15,
  lightReport: 80, reconnect: 40, slider: 40, playerGrace: 80, weather: 60_000,
};

type States = { [P in Panel as P["panel"]]: P["state"] };
type Ask = Extract<HubMessage, { type: "ask" }>;
export interface Heard {
  readonly text: string;
  readonly sentences: string[];
  readonly sounds: string[];
  readonly ask: Ask | null;
  /** Sentences that came with sound. */
  readonly voiced: number;
}

/** A screen on the other end of a real WebSocket. It checks what a screen relies on, like order. */
export class Screen {
  readonly messages: HubMessage[] = [];
  readonly complaints: string[] = [];
  /** A real screen says when it finished talking. Off, it keeps talking until told otherwise. */
  finishes = true;
  closed = false;
  private turns = 0;
  private wantsAudio = false;
  private readonly seqs = new Map<string, number>();
  private readonly listeners = new Set<() => void>();
  audioFrames = 0;
  firstAudioAt: number | null = null;

  private constructor(private readonly socket: WebSocket) {
    socket.binaryType = "arraybuffer";
    socket.addEventListener("message", ({ data }) => this.take(data));
    socket.addEventListener("close", () => {
      this.closed = true;
      this.listeners.forEach((listener) => listener());
    });
  }

  static async open(port: number, hello: Partial<Extract<DeviceMessage, { type: "hello" }>> | null = {}): Promise<Screen> {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/link`);
    const screen = new Screen(socket);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve);
      socket.addEventListener("error", reject);
    });
    if (hello !== null) {
      screen.send({ type: "hello", device: "echo", token: TOKEN, version: 1, ...hello });
      await screen.until(() => screen.closed || screen.messages.some((message) => message.type === "welcome"));
    }
    return screen;
  }

  send(message: DeviceMessage): void {
    this.socket.send(JSON.stringify(message));
  }
  sendRaw(data: string | Uint8Array<ArrayBuffer>): void {
    this.socket.send(data);
  }
  async close(): Promise<void> {
    this.socket.close();
    await this.until(() => this.closed);
  }

  private take(data: unknown): void {
    if (typeof data !== "string") {
      if (!this.wantsAudio) this.complaints.push("sound without a sentence");
      this.wantsAudio = false;
      this.audioFrames++;
      this.firstAudioAt ??= performance.now();
    } else {
      if (this.wantsAudio) this.complaints.push("a sentence's sound did not follow it");
      const message = JSON.parse(data) as HubMessage;
      this.messages.push(message);
      if (message.type === "say") {
        this.wantsAudio = message.audio;
        const seq = this.seqs.get(message.turn) ?? 0;
        if (message.seq !== seq) this.complaints.push(`sentence ${message.seq} came when ${seq} was next`);
        this.seqs.set(message.turn, message.last ? Number.NaN : seq + 1);
        if (message.last && this.finishes) this.send({ type: "say.done", turn: message.turn });
      }
    }
    this.listeners.forEach((listener) => listener());
  }

  async until(check: () => boolean, ms = 3_000): Promise<void> {
    if (check()) return;
    await new Promise<void>((resolve, reject) => {
      const done = () => {
        if (!check()) return;
        clearTimeout(timer);
        clearInterval(polling);
        this.listeners.delete(done);
        resolve();
      };
      // Some things to wait for, like a request to Claude, send the screen nothing.
      const polling = setInterval(done, 5);
      const timer = setTimeout(() => {
        clearInterval(polling);
        this.listeners.delete(done);
        reject(new Error(`Nothing like that came. Last: ${JSON.stringify(this.messages.slice(-8))}`));
      }, ms);
      this.listeners.add(done);
    });
  }

  /** Waits for a kind of message that came after `from`. */
  async next<T extends HubMessage["type"]>(
    type: T,
    from = this.messages.length,
    check: (message: Extract<HubMessage, { type: T }>) => boolean = () => true,
    ms?: number,
  ): Promise<Extract<HubMessage, { type: T }>> {
    const find = () =>
      this.messages.slice(from).find((message): message is Extract<HubMessage, { type: T }> => message.type === type && check(message as Extract<HubMessage, { type: T }>));
    await this.until(() => find() !== undefined, ms);
    return find() as Extract<HubMessage, { type: T }>;
  }

  latest<T extends HubMessage["type"]>(type: T): Extract<HubMessage, { type: T }> | undefined {
    return this.messages.findLast((message): message is Extract<HubMessage, { type: T }> => message.type === type);
  }

  /** Types something and waits for the whole answer. */
  async type(text: string): Promise<Heard> {
    const from = this.messages.length;
    const turn = `turn-${++this.turns}`;
    this.send({ type: "text", turn, text });
    return this.answer(from, turn);
  }

  /** Says something out loud and waits for the whole answer. */
  async speak(text: string, spoken: Partial<Spoken> = {}): Promise<Heard> {
    const from = this.messages.length;
    const turn = this.talk(text, spoken);
    return this.answer(from, turn);
  }

  talk(text: string, spoken: Partial<Spoken> = {}): string {
    const turn = this.startTalking();
    this.stopTalking(turn, text, spoken);
    return turn;
  }
  startTalking(): string {
    const turn = `turn-${++this.turns}`;
    this.send({ type: "listen.start", turn });
    return turn;
  }
  stopTalking(turn: string, text: string, spoken: Partial<Spoken> = {}): void {
    const pcm = speech({ text, ...spoken });
    for (let at = 0; at < pcm.length; at += 1280) this.socket.send(pcm.slice(at, at + 1280));
    this.send({ type: "listen.end", turn });
  }

  /** Taps something on a panel and waits to hear how it went. */
  async tap(what: Tap, ms?: number): Promise<Extract<HubMessage, { type: "tap.done" }>> {
    const id = `tap-${++this.turns}`;
    const from = this.messages.length;
    this.send({ type: "tap", id, do: what });
    return this.next("tap.done", from, (done) => done.id === id, ms);
  }
  /** Opens a panel and waits for its first state. */
  async open<P extends PanelName>(panel: P): Promise<States[P]> {
    const from = this.messages.length;
    this.send({ type: "panel.open", panel });
    return this.panel(panel, () => true, from);
  }
  /** The next state of an open panel that fits, or the one it has already. */
  async panel<P extends PanelName>(panel: P, check: (state: States[P]) => boolean, from = 0): Promise<States[P]> {
    const now = () => this.messages.slice(from).findLast((message) => message.type === "panel" && message.panel === panel) as { state: States[P] } | undefined;
    const fits = () => {
      const shown = now();
      return shown !== undefined && check(shown.state) ? shown.state : null;
    };
    await this.until(() => fits() !== null);
    return fits() as States[P];
  }

  /** Presses a button and waits for what he says about it. */
  async press(ask: Ask, yes: boolean): Promise<Heard> {
    const from = this.messages.length;
    this.send({ type: "answer", ask: ask.ask, yes });
    return this.unasked(from);
  }

  /** Something he says by himself. */
  async unasked(from = this.messages.length, ms?: number): Promise<Heard> {
    const { turn } = await this.next("say", from, (say) => say.turn.startsWith("hub-") && say.last, ms);
    return this.collect(from, turn);
  }

  private async answer(from: number, turn: string): Promise<Heard> {
    const isOver = () => {
      const start = this.messages.findIndex((message, at) => at >= from && message.type === "mood" && message.mood === "thinking");
      if (start < 0) return false;
      const since = this.messages.slice(start);
      return since.some((message) => (message.type === "say" && message.turn === turn && message.last) || (message.type === "mood" && (message.mood === "idle" || message.mood === "sleepy")));
    };
    await this.until(isOver);
    return this.collect(from, turn);
  }

  private collect(from: number, turn: string): Heard {
    const messages = this.messages.slice(from);
    const says = messages.filter((message) => message.type === "say").filter((say) => say.turn === turn);
    const sentences = says.map((say) => say.text).filter(Boolean);
    return {
      text: sentences.join(" "),
      sentences,
      voiced: says.filter((say) => say.audio).length,
      sounds: messages.flatMap((message) => (message.type === "sound" ? [message.sound] : [])),
      ask: messages.findLast((message) => message.type === "ask") ?? null,
    };
  }
}

export interface Home {
  readonly claude: FakeClaude;
  readonly voice: FakeVoice;
  readonly joshify: FakeJoshify;
  readonly t3: FakeT3;
  readonly lights: FakeLights;
  readonly weather: FakeWeather;
  readonly dir: string;
  hub: Hub;
  screen: Screen;
  /** Starts the hub again on the same files, as after a reboot. */
  restart(): Promise<void>;
  stop(): Promise<void>;
}

type Fakes = Omit<Home, "hub" | "screen" | "restart" | "stop">;
export interface Changes {
  readonly waits?: Partial<Waits>;
  readonly config?: Partial<Config> | ((parts: Fakes) => Partial<Config>);
  readonly before?: (parts: Fakes) => void;
}

export const openHome = async ({ waits, config: changes, before }: Changes = {}): Promise<Home> => {
  const parts = { claude: new FakeClaude(), voice: new FakeVoice(), joshify: new FakeJoshify(), t3: new FakeT3(), lights: new FakeLights(), weather: new FakeWeather(), dir: mkdtempSync(join(tmpdir(), "benny-")) };
  const joshifyToken = join(parts.dir, "joshify-token");
  const t3Token = join(parts.dir, "t3-token.json");
  writeFileSync(joshifyToken, `${parts.joshify.token}\n`);
  writeFileSync(t3Token, JSON.stringify({ accessToken: "t3-token", expiresAt: Date.now() + 3600_000, url: parts.t3.host.url }));
  before?.(parts);
  const config: Config = {
    host: "127.0.0.1",
    port: 0,
    dataDir: join(parts.dir, "data"),
    devices: new Map([["echo", TOKEN], ["kitchen", `${TOKEN}-2`]]),
    timezone: "America/Toronto",
    quietHours: null,
    claude: { apiKey: "test-key", baseUrl: parts.claude.url, model: "claude-opus-5-6", effort: "low" },
    voiceUrl: parts.voice.url,
    music: { url: parts.joshify.host.url, tokenFile: joshifyToken, sessionUrl: null },
    lightsUrl: parts.lights.url,
    agents: { url: parts.t3.host.url, tokenFile: t3Token },
    weather: null,
    waits: { ...FAST, ...waits },
    ...(typeof changes === "function" ? changes(parts) : changes),
  };
  const start = async () => {
    const hub = startHub(config);
    const screen = await Screen.open(hub.port);
    // The lights, music and agents arrive a moment after the screen does.
    await Bun.sleep(25);
    return { hub, screen };
  };
  const home: Home = {
    ...parts,
    ...(await start()),
    restart: async () => {
      home.hub.stop();
      Object.assign(home, await start());
    },
    stop: async () => {
      home.hub.stop();
      await Promise.all([parts.claude.stop(), parts.voice.stop(), parts.joshify.stop(), parts.t3.host.stop(), parts.lights.stop(), parts.weather.stop()]);
      rmSync(parts.dir, { recursive: true, force: true });
    },
  };
  return home;
};

/** As he runs for now, without Claude, in a home with music, lights, agents and weather like a real one. */
export const furnished = ({ before, config, waits }: Changes = {}): Promise<Home> =>
  openHome({
    ...(waits === undefined ? {} : { waits }),
    config: (parts) => ({
      claude: { apiKey: null, baseUrl: "http://127.0.0.1:1", model: "claude-opus-5-6", effort: "low" },
      weather: { url: parts.weather.url, latitude: 12.3456, longitude: -65.4321 },
      ...(typeof config === "function" ? config(parts) : config),
    }),
    before: (parts) => {
      parts.joshify.catalog = CATALOG;
      parts.lights.furnish();
      before?.(parts);
    },
  });

/** With Joshify's session too: the queue, seeking, and the Echo as a player. */
export const withSession = (parts: Pick<Home, "joshify" | "dir">): Partial<Config> => ({
  music: { url: parts.joshify.host.url, tokenFile: join(parts.dir, "joshify-token"), sessionUrl: parts.joshify.session.url },
});
