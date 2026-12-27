import { randomUUID } from "node:crypto";
import type { AgentCard, CatSound, DeviceMessage, HubMessage, InfoCard, Mood, Music } from "@benny/protocol";
import { type AgentWatcher, type News, newsLine } from "./agents.ts";
import { type Brain, BrainError, type BrainProblem, Conversation } from "./brain.ts";
import { JOSHIFY, trouble } from "./commands/command.ts";
import { isTask } from "./commands/clock.ts";
import { Commands } from "./commands/index.ts";
import { spokenLength } from "./commands/words.ts";
import type { Config } from "./config.ts";
import { type Action, type Closed, type Gate, GateError, type Ticket } from "./gate.ts";
import type { Lights } from "./lights.ts";
import { formatLocal, utcOffset } from "./localtime.ts";
import { log, reason } from "./log.ts";
import { ServiceError } from "./mcp.ts";
import { type EchoPlayer, type MusicPlayer, whyNotPlaying } from "./music.ts";
import { Panels } from "./panels.ts";
import { Reply } from "./reply.ts";
import type { SavedTimer, Store } from "./store.ts";
import type { T3 } from "./t3.ts";
import { asData, oneLine, visible } from "./text.ts";
import type { Timers } from "./timers.ts";
import { clock, type ToolContext } from "./tools.ts";
import type { Voice } from "./voice.ts";
import type { Weather } from "./weather.ts";
import { readAnswer } from "./yesno.ts";

export type Send = (message: HubMessage, audio?: Uint8Array) => void;

export interface Parts {
  readonly config: Config;
  readonly gate: Gate;
  readonly store: Store;
  readonly timers: Timers;
  readonly music: MusicPlayer;
  readonly lights: Lights;
  readonly weather: Weather;
  readonly t3: T3;
  readonly watcher: AgentWatcher;
  readonly voice: Voice;
  readonly brain: Brain;
  /** Names Josh gave to his lights and projects, which speech to text would misspell. */
  readonly names: () => string[];
  /** Other panels are open than before. */
  readonly watching: () => void;
}

/** From one thing Josh says to the end of the answer. */
interface Turn {
  readonly id: string;
  readonly startedAt: number;
  readonly abort: AbortController;
  readonly reply: Reply;
  /** Claude is behind it, so Claude should know if it was cut off. */
  isClaude: boolean;
  isAsking: boolean;
  hasSound: boolean;
}

interface Recording {
  readonly turn: string;
  readonly startedAt: number;
  readonly chunks: Uint8Array[];
  bytes: number;
}

const BYTES_PER_SECOND = 32_000;
const LONGEST_SPEECH = 30 * BYTES_PER_SECOND;
const LONGEST_LISTEN_MS = 35_000;
const SHORTEST_SPEECH = 0.2 * BYTES_PER_SECOND;
/** Below this, speech to text is guessing. */
const MIN_CONFIDENCE = 0.3;
const MAX_CARDS = 6;
/** The screen says when it is done talking. Without word from it, this long after he should be. */
const GRACE_MS = 8_000;
const MAX_CONVERSATION_TOKENS = 80_000;
const RECAP_FOR = 3 * 3600_000;
const NEWS_FOR = 30 * 60_000;

/** What he says when Claude should have answered. Without a key he goes by his own rules, and nothing is wrong. */
const TROUBLE: Record<Exclude<BrainProblem, "no-key">, string> = {
  "bad-key": "My brain key isn't working. It needs a look on the server.",
  busy: "My brain is swamped right now. Try me again in a minute.",
  unreachable: "I can't reach my brain right now. Timers and the time still work.",
  declined: "I can't help with that one.",
  confused: "Sorry, I lost my train of thought. Say that again?",
};
const ABOUT: Record<Action["kind"], string> = {
  "agent.start": "starting an agent",
  "agent.reply": "writing to an agent",
  "agent.answer": "answering an agent",
  "agent.stop": "stopping an agent",
  "memory.forget": "deleting memories",
  "memory.add": "remembering something",
};
const WHY: Record<Closed, string> = {
  yes: "he said yes",
  no: "he said no",
  unclear: "his answer was not a clear yes",
  expired: "he did not answer in time",
  interrupted: "he stopped it",
  gone: "his screen lost its connection",
};
const DONE: Record<Action["kind"], string> = {
  "agent.start": "Okay, it's on it.",
  "agent.reply": "Okay, I told it.",
  "agent.answer": "Okay, I answered it.",
  "agent.stop": "Okay, I stopped it.",
  "memory.forget": "Gone. I forgot it.",
  "memory.add": "Got it. I'll remember.",
};

/** One device and the one conversation it has. It outlives the connection, so a dropped Wi-Fi loses nothing. */
export class Session {
  private link: Send | null = null;
  private turn: Turn | null = null;
  /** The turn before, winding down. The next one waits for it, so the history stays in order. */
  private windingDown: Promise<void> = Promise.resolve();
  private recording: Recording | null = null;
  private resting: ReturnType<typeof setTimeout> | undefined;

  private conversation = new Conversation();
  /** What happened since Claude last heard, for the next hub note. */
  private notes: string[] = [];
  private outsideNotes: string[] = [];
  private recent: { readonly at: number; readonly josh: string; readonly benny: Reply }[] = [];
  private talkedAt = 0;

  private readonly cards = new Map<string, InfoCard>();
  private closedAway: string[] = [];
  private rung: SavedTimer[] = [];
  private news: News[] = [];
  private quietSince = Date.now();
  private pumping: ReturnType<typeof setTimeout> | undefined;

  readonly panels: Panels;
  private readonly commands: Commands;
  /** This screen, as a place where music can play. */
  private readonly echo: EchoPlayer = { order: (play) => this.send({ type: "player", play }) };

  constructor(
    readonly device: string,
    private readonly parts: Parts,
  ) {
    this.commands = new Commands({ ...parts, device, timezone: parts.config.timezone }, parts.config.waits);
    this.panels = new Panels(device, parts, {
      panel: (panel) => this.send({ type: "panel", ...panel }),
      done: (id, result) => this.send({ type: "tap.done", id, ...result }),
      ask: (action) => this.askByHand(action),
      watching: () => parts.watching(),
    });
  }

  get isConnected(): boolean {
    return this.link !== null;
  }

  connect(link: Send): void {
    this.link = link;
    this.send({ type: "welcome", name: "Benny", now: new Date().toISOString(), utcOffset: utcOffset(this.parts.config.timezone) });
    this.closedAway.forEach((ask) => this.send({ type: "ask.closed", ask }));
    this.closedAway = [];
    this.showTimers();
    this.showMusic(this.parts.music.current);
    this.showAgents(this.parts.watcher.cards);
    this.cards.forEach((card) => this.send({ type: "card", card }));
    this.quietSince = Date.now();
    this.rest();
    this.parts.brain.warm();
  }

  disconnect(): void {
    this.link = null;
    this.panels.close();
    this.parts.music.detachEcho(this.echo);
    this.recording = null;
    this.cutIn();
    this.parts.gate.drop(this.device, "gone");
    clearTimeout(this.pumping);
  }

  showTimers(): void {
    this.send({ type: "timers", timers: this.parts.timers.list(this.device) });
    this.panels.changed("timers");
  }
  showMusic(music: Music | null): void {
    this.send({ type: "music", music });
  }
  showAgents(agents: AgentCard[]): void {
    this.send({ type: "agents", agents });
  }
  problem(message: string): void {
    this.send({ type: "problem", message });
  }

  timerDone(timer: SavedTimer): void {
    // The screen rings by itself. This only adds his voice.
    if (this.link === null) return;
    this.showTimers();
    this.rung.push(timer);
    this.pump();
  }

  agentNews(news: readonly News[]): void {
    if (this.link === null) return;
    this.news.push(...news);
    this.pump();
  }

  receive(message: DeviceMessage): void {
    switch (message.type) {
      case "hello":
        return;
      case "listen.start":
        this.cutIn();
        this.record(message.turn);
        this.mood("listening");
        this.parts.brain.warm();
        return;
      case "listen.end": {
        const { recording } = this;
        if (recording === null || recording.turn !== message.turn) return;
        this.recording = null;
        return this.begin(message.turn, "thinking", (turn) => this.listenTo(turn, recording));
      }
      case "text": {
        this.recording = null;
        const heard = { text: tidy(message.text), confidence: 1, startedAt: Date.now() };
        return this.begin(message.turn, "thinking", async (turn) => {
          if (heard.text !== "") this.send({ type: "heard", turn: turn.id, text: heard.text, final: true });
          await this.take(turn, heard);
        });
      }
      case "interrupt":
        this.recording = null;
        this.cutIn();
        this.parts.gate.drop(this.device, "interrupted");
        this.parts.timers.hush(this.device);
        return this.rest();
      case "answer": {
        const ending = this.parts.gate.answer(this.device, message.ask, message.yes);
        // An old button. Taking its question off the screen is all it can do.
        if (ending === null) return this.send({ type: "ask.closed", ask: message.ask });
        this.recording = null;
        const { ticket, how } = ending;
        if (ticket !== null) return this.carryOut(ticket);
        return this.begin(hubTurn(), "thinking", async ({ reply }) => reply.say(how === "expired" ? "That was too late, so I left it." : "Okay, I won't."));
      }
      case "music": {
        const action = message.action === "play" ? "resume" : message.action;
        this.parts.music.control(action).then(
          (outcome) => {
            const why = whyNotPlaying(outcome, "tv");
            if (why !== null) this.problem(why);
          },
          (error: unknown) => {
            log.warn("music.button_failed", { error: reason(error) });
            this.problem(trouble(error, JOSHIFY));
          },
        );
        return;
      }
      case "timer.cancel":
        this.parts.timers.cancel(this.device, message.timer);
        return this.showTimers();
      case "say.done":
        if (this.turn?.id === message.turn && this.turn.reply.isSent) this.rest(this.turn);
        return;
      case "panel.open":
        return this.panels.show(message.panel);
      case "panel.close":
        return this.panels.close(message.panel);
      case "tap":
        return void this.panels.tap(message.id, message.do);
      case "player.ready":
        return this.parts.music.attachEcho(this.echo);
      case "player.at":
        return this.parts.music.echoAt(this.echo, message.entry, message.positionMs, message.playing);
      case "player.ended":
      case "player.failed":
        return this.parts.music.echoEnded(this.echo, message.entry, message.type === "player.failed");
    }
  }

  private record(turn: string): void {
    const recording: Recording = { turn, startedAt: Date.now(), chunks: [], bytes: 0 };
    this.recording = recording;
    // If the end never arrives, what came so far is what he said.
    const limit = setTimeout(() => this.recording === recording && this.receive({ type: "listen.end", turn }), LONGEST_LISTEN_MS);
    limit.unref();
  }

  /** His voice, while the screen shows that it listens. Anything outside of that is dropped. */
  audio(chunk: Uint8Array): void {
    const { recording } = this;
    if (recording === null || recording.bytes + chunk.length > LONGEST_SPEECH) return;
    recording.chunks.push(chunk);
    recording.bytes += chunk.length;
  }

  private begin(id: string, mood: Mood, work: (turn: Turn) => Promise<void>): void {
    this.cutIn();
    const abort = new AbortController();
    const turn: Turn = {
      id,
      startedAt: Date.now(),
      abort,
      isClaude: false,
      isAsking: false,
      hasSound: false,
      reply: new Reply(id, this.parts.voice, (message, audio) => this.send(message, audio), abort.signal, () => {
        log.info("turn.speaking", { device: this.device, sentenceMs: (turn.reply.firstSentenceAt ?? 0) - turn.startedAt, firstWordMs: Date.now() - turn.startedAt });
        this.mood(turn.isAsking ? "alert" : "talking");
      }),
    };
    this.turn = turn;
    this.mood(mood);
    const before = this.windingDown;
    this.windingDown = (async () => {
      await before;
      if (abort.signal.aborted) return;
      try {
        await work(turn);
      } catch (error) {
        log.error("turn.broke", { error: reason(error) });
        turn.reply.say("Something went wrong in my head. Try that again.");
      }
      await turn.reply.end();
      if (this.turn !== turn) return;
      if (turn.reply.isEmpty) this.rest(turn);
      else this.resting = setTimeout(() => this.rest(turn), turn.reply.overAt - Date.now() + GRACE_MS);
    })();
  }

  /** Stops what he is thinking or saying, at any point. A waiting question stays open: this may be the answer. */
  private cutIn(): void {
    const { turn } = this;
    clearTimeout(this.resting);
    if (turn === null) return;
    this.turn = null;
    this.quietSince = Date.now();
    const heard = turn.reply.heardByNow();
    turn.abort.abort();
    if (!turn.isClaude || turn.isAsking || heard === null) return;
    this.notes.push(heard === "" ? "Josh cut you off before you said anything." : `Josh cut you off. He heard only: ${quoted(heard)}`);
  }

  private rest(turn?: Turn): void {
    if (turn !== undefined) {
      if (this.turn !== turn) return;
      this.turn = null;
      this.quietSince = Date.now();
    }
    clearTimeout(this.resting);
    if (this.parts.gate.waiting(this.device) !== undefined) return this.mood("alert");
    this.mood(this.isNight() ? "sleepy" : "idle");
    this.pump();
  }

  private async listenTo(turn: Turn, recording: Recording): Promise<void> {
    let heard: { text: string; confidence: number } = { text: "", confidence: 0 };
    if (recording.bytes >= SHORTEST_SPEECH) {
      const pcm = new Uint8Array(Buffer.concat(recording.chunks));
      // Samples are two bytes. Half a sample would turn the rest into noise.
      // No hints for an answer: a light called "Yes" must not help a mumble along.
      const hints = this.parts.gate.waiting(this.device) === undefined ? this.parts.names() : [];
      const transcript = await this.parts.voice.transcribe(pcm.subarray(0, pcm.length - (pcm.length % 2)), hints, turn.abort.signal);
      if (turn.abort.signal.aborted) return;
      log.info("turn.heard", { device: this.device, ms: Date.now() - turn.startedAt });
      if (transcript === null) {
        this.problem("I can't hear you: the voice service is down.");
        return turn.reply.say("My ears aren't working right now.");
      }
      heard = { text: transcript.noSpeech ? "" : tidy(transcript.text), confidence: transcript.confidence };
      if (heard.text !== "") this.send({ type: "heard", turn: turn.id, text: heard.text, final: true });
    }
    await this.take(turn, { ...heard, startedAt: recording.startedAt });
  }

  /** What to do with his words: they may stop a bell, answer a question, or be for Claude. */
  private async take(turn: Turn, heard: { text: string; confidence: number; startedAt: number }): Promise<void> {
    const { gate, timers } = this.parts;
    const { text } = heard;
    const words = text === "" ? 0 : text.split(" ").length;
    const hushed = isHush(text) && timers.hush(this.device);
    if (gate.waiting(this.device) !== undefined) {
      const { how, ticket } = gate.hear(this.device, heard) ?? { how: "gone", ticket: null };
      if (ticket !== null) return this.speakResult(turn, this.perform(ticket));
      if (how === "no") return turn.reply.say("Okay, I won't.");
      if (how === "expired") return turn.reply.say("That was too late, so I left it.");
      // Short and unclear was meant as an answer. Longer words are something new to talk about.
      if (words <= 3) return turn.reply.say("I didn't hear a clear yes, so I left it.");
    }
    if (hushed || text === "") return;
    if (heard.confidence < MIN_CONFIDENCE) return turn.reply.say("Sorry, I didn't catch that.");
    if (this.parts.config.claude.apiKey === null) await this.obey(turn, text);
    else await this.think(turn, text);
  }

  /** Without Claude, which is how he runs for now: plain rules, and lines written beforehand. */
  private async obey(turn: Turn, words: string): Promise<void> {
    // Nobody is there to read them.
    this.notes = [];
    this.outsideNotes = [];
    const slow = setTimeout(() => turn.reply.say("Hang on."), this.parts.config.waits.slowTool);
    const { say, sound } = await this.commands.answer(words, turn.abort.signal).finally(() => clearTimeout(slow));
    if (turn.abort.signal.aborted) return;
    if (sound !== undefined) this.sound(turn, sound);
    say.forEach((sentence) => turn.reply.say(sentence));
  }

  private async think(turn: Turn, words: string): Promise<void> {
    const { brain } = this.parts;
    turn.isClaude = true;
    const note = this.note();
    const { conversation } = this;
    this.recent = [...this.recent, { at: Date.now(), josh: words, benny: turn.reply }].slice(-4);
    const context: ToolContext & { readonly isAsking: boolean } = {
      device: this.device,
      signal: turn.abort.signal,
      get hasOutsideText() {
        return conversation.hasOutsideText;
      },
      get isAsking() {
        return turn.isAsking;
      },
      propose: (action) => this.propose(turn, action),
      showCard: (card) => this.showCard(card),
      clearCard: (id) => this.clearCard(id),
      sound: (sound) => this.sound(turn, sound),
    };
    try {
      await brain.respond(conversation, { note, words }, context, {
        text: (delta) => turn.reply.write(delta),
        pause: () => turn.reply.flush(),
        slow: () => turn.reply.isEmpty && turn.reply.say("Hang on."),
      });
    } catch (error) {
      if (turn.abort.signal.aborted) return;
      if (!(error instanceof BrainError) || error.kind === "no-key") throw error;
      this.withoutClaude(turn, words, error.kind);
    }
  }

  private withoutClaude({ reply }: Turn, words: string, kind: keyof typeof TROUBLE): void {
    if (kind === "bad-key") this.problem("Benny's brain key isn't working.");
    this.notes.push("You could not answer Josh's last message: something failed on the way.");
    if (!reply.isEmpty) return reply.say("Sorry, I lost my train of thought there.");
    reply.say((kind === "declined" ? null : this.commands.clock(words)) ?? TROUBLE[kind]);
  }

  /** Asks about something tapped on the screen. False when something else came in between. */
  private askByHand(action: Action): Promise<boolean> {
    this.recording = null;
    return new Promise((resolve, reject) => {
      this.begin(hubTurn(), "thinking", async (turn) => {
        try {
          this.propose(turn, action);
          resolve(true);
        } catch (error) {
          reject(error);
        }
      });
      this.turn?.abort.signal.addEventListener("abort", () => resolve(false));
    });
  }

  private propose(turn: Turn, action: Action): void {
    if (turn.abort.signal.aborted) throw new GateError("Josh cut this off.");
    const ask = this.parts.gate.propose(this.device, action, (how) => this.closed(ask.id, action.kind, how));
    turn.isAsking = true;
    this.send({ type: "ask", ask: ask.id, question: ask.question, ...(ask.detail === undefined ? {} : { detail: ask.detail }), expiresAt: new Date(ask.expiresAt).toISOString() });
    this.mood("alert");
    turn.reply.flush();
    turn.reply.say(ask.question);
  }

  private closed(ask: string, kind: Action["kind"], how: Closed): void {
    if (this.link === null) this.closedAway.push(ask);
    else this.send({ type: "ask.closed", ask });
    if (how === "yes") return;
    this.notes.push(`The question to Josh about ${ABOUT[kind]} closed without a yes: ${WHY[how]}. Nothing was done.`);
    const isFree = this.recording === null && (this.turn === null || this.turn.isAsking);
    if (how === "expired" && isFree && this.link !== null) {
      this.begin(hubTurn(), "idle", async ({ reply }) => reply.say("No answer, so I left it."));
    }
  }

  private carryOut(ticket: Ticket): void {
    // Starts at once and runs to its end, whatever happens to the talking around it.
    const result = this.perform(ticket);
    this.begin(hubTurn(), "thinking", (turn) => this.speakResult(turn, result));
  }

  private async speakResult({ reply }: Turn, result: Promise<string>): Promise<void> {
    const slow = setTimeout(() => reply.say("Hang on."), this.parts.config.waits.slowTool);
    reply.say(await result.finally(() => clearTimeout(slow)));
  }

  /** Does what he said yes to, once, and says how it went. */
  private async perform(ticket: Ticket): Promise<string> {
    const { t3, store, gate, watcher } = this.parts;
    const { kind } = ticket;
    try {
      switch (kind) {
        case "agent.start":
          await t3.start(ticket);
          break;
        case "agent.reply":
          await t3.reply(ticket);
          break;
        case "agent.answer":
          await t3.answer(ticket);
          break;
        case "agent.stop":
          await t3.stop(ticket);
          break;
        case "memory.forget":
          store.forget(ticket);
          break;
        case "memory.add":
          store.addMemory(gate.redeem(ticket, kind).text);
      }
      this.notes.push(`Josh said yes to ${ABOUT[kind]}, and it was done.`);
      if (kind.startsWith("agent.")) void watcher.look();
      return DONE[kind];
    } catch (error) {
      log.warn("action.failed", { kind, error: reason(error) });
      const how = error instanceof ServiceError ? error.kind : "refused";
      // With no answer it may still have arrived. Trying again by itself could send it twice.
      if (how === "unreachable") {
        this.notes.push(`Josh said yes to ${ABOUT[kind]}, but T3 Code did not answer. It may or may not have arrived. Look before you propose it again.`);
        return "T3 Code didn't answer, so I'm not sure it got there. Best check before we try again.";
      }
      this.notes.push(`Josh said yes to ${ABOUT[kind]}, but it was not done.`);
      if (how === "auth") return "I couldn't. T3 Code wants me to sign in again first.";
      this.outsideNotes.push(asData("T3 Code", { failed: error instanceof Error ? error.message : "It refused." }));
      return "That didn't work. T3 Code turned it down.";
    }
  }

  private showCard(card: InfoCard): void {
    this.cards.delete(card.id);
    this.cards.set(card.id, card);
    this.send({ type: "card", card });
    const [oldest] = this.cards.keys();
    if (this.cards.size > MAX_CARDS && oldest !== undefined) this.clearCard(oldest);
  }

  private clearCard(id: string): boolean {
    if (!this.cards.delete(id)) return false;
    this.send({ type: "card.clear", id });
    return true;
  }

  private sound(turn: Turn, sound: CatSound): boolean {
    if (turn.hasSound || turn.abort.signal.aborted) return false;
    turn.hasSound = true;
    this.send({ type: "sound", sound });
    return true;
  }

  /** Brings up what waited for a quiet moment. Never into a conversation, a question or his own voice. */
  private pump(): void {
    clearTimeout(this.pumping);
    if (this.link === null || this.turn !== null || this.recording !== null || this.parts.gate.waiting(this.device) !== undefined) return;
    const ringing = new Set(this.parts.timers.list(this.device).map((timer) => timer.id));
    this.rung = this.rung.filter((timer) => ringing.has(timer.id));
    if (this.rung.length > 0) {
      const labels = this.rung.map((timer) => timer.label);
      this.rung = [];
      const [label] = labels;
      const line =
        labels.length > 1
          ? "Josh, your timers are done."
          : label != null && isTask(label)
            ? `Josh, your timer is done: ${label}.`
            : `Josh, your ${label ? `${label} ` : ""}timer is done.`;
      this.notes.push(`${labels.length > 1 ? "Timers" : "A timer"} finished, and you told Josh.`);
      return this.announce(line, "meow");
    }
    this.news = this.isNight() ? [] : this.news.filter((news) => Date.now() - news.at < NEWS_FOR);
    if (this.news.length === 0) return;
    const wait = this.quietSince + this.parts.config.waits.newsAfterQuiet - Date.now();
    if (wait > 0) {
      this.pumping = setTimeout(() => this.pump(), wait);
      return;
    }
    const line = newsLine(this.news);
    this.news = [];
    this.notes.push("You brought up news about Josh's agents by yourself. What you said is in the data below.");
    this.outsideNotes.push(asData("T3 Code", { you_said: line }));
    this.announce(line, "chirp");
  }

  private announce(line: string, sound: CatSound): void {
    this.begin(hubTurn(), "alert", async (turn) => {
      this.sound(turn, sound);
      turn.reply.say(line);
    });
  }

  /** The hub's note in front of his words: everything that changes, so the fixed part never has to. */
  private note(): string {
    const { config, timers, store } = this.parts;
    const isStale = Date.now() - this.talkedAt > config.waits.conversation;
    const lines: string[] = [];
    if (this.conversation.messages.length > 0 && (isStale || this.conversation.size > MAX_CONVERSATION_TOKENS)) {
      const { hasOutsideText } = this.conversation;
      this.conversation = new Conversation();
      const recap = this.recent.filter((exchange) => Date.now() - exchange.at < RECAP_FOR);
      if (recap.length > 0) {
        lines.push("Earlier today:", ...recap.map(({ josh, benny }) => `- Josh: ${quoted(josh)} You: ${quoted(benny.text)}`));
        // What he said back then may repeat what others wrote.
        this.conversation.hasOutsideText = hasOutsideText;
      }
    }
    this.talkedAt = Date.now();
    lines.unshift(`It is ${clock(config.timezone)} (${config.timezone}).`);
    if (this.conversation.messages.length === 0) {
      const memories = store.memories().map((memory) => `- ${memory.id}: ${plain(memory.text)}`);
      lines.push(...(memories.length === 0 ? ["You remember nothing about Josh yet."] : ["What you remember about Josh:", ...memories]));
    }
    const running = timers.list(this.device).map((timer) => {
      const left = (Date.parse(timer.endsAt) - Date.now()) / 1000;
      return `- ${timer.id}${timer.label === undefined ? "" : ` ${quoted(timer.label)}`}: ${left <= 0 ? "ringing" : `${spokenLength(left)} left${timer.pausedLeftMs === undefined ? "" : ", paused"}`}`;
    });
    if (running.length > 0) lines.push("Timers:", ...running);
    if (this.cards.size > 0) lines.push(`Cards on the screen: ${[...this.cards.keys()].map(quoted).join(", ")}.`);
    if (this.notes.length > 0) lines.push("Since he last spoke:", ...this.notes.map((note) => `- ${note}`));
    if (this.outsideNotes.length > 0) {
      lines.push(...this.outsideNotes);
      this.conversation.hasOutsideText = true;
    }
    this.notes = [];
    this.outsideNotes = [];
    return lines.join("\n");
  }

  private isNight(): boolean {
    const { quietHours, timezone } = this.parts.config;
    if (quietHours === null) return false;
    const hour = Number(formatLocal(timezone, { hour: "numeric", hourCycle: "h23" }));
    const { from, to } = quietHours;
    return from <= to ? hour >= from && hour < to : hour >= from || hour < to;
  }

  private mood(mood: Mood): void {
    this.send({ type: "mood", mood });
  }

  private send(message: HubMessage, audio?: Uint8Array): void {
    this.link?.(message, audio);
  }
}

/** Speech the hub starts by itself gets a turn of its own. */
const hubTurn = (): string => `hub-${randomUUID()}`;
const tidy = (text: string): string => visible(text).replace(/\s+/g, " ").trim().slice(0, 2000);
const plain = (text: string): string => oneLine(text, 400).replaceAll("<", "‹");
const quoted = (text: string): string => `"${plain(text).replaceAll('"', "'")}"`;

/** What he says to a ringing timer. */
const isHush = (text: string): boolean =>
  text !== "" && (readAnswer(text) === "no" || /^(?:ok|okay|all right|alright|thanks|thank you|got it|enough|quiet|shush|shh+)(?: benny)?[.!]?$/i.test(text));
