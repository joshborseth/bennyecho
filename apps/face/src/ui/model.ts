/** What the screen knows, and how each message changes it. No DOM in here. */
import type { AgentCard, AgentsPanel, HubMessage, InfoCard, LightsPanel, Mood, Music, MusicPanel, Timer, WeatherPanel } from "../../../../packages/protocol/src/index";
import { clean } from "./dom";

export type Connection = "online" | "offline" | "connecting";

export interface Ask { id: string; question: string; detail: string; expiresAt: number; askedAt: number; answer: "yes" | "no" | "late" | null; hideAt: number }
/** `leftMs` is set while it is paused. */
export interface RunningTimer { id: string; label: string; endsAt: number; seenAt: number; leftMs: number | null }

const PROBLEM_SHOWS = 9000;
const ASK_FALLBACK = 30_000;

export class Model {
  connection: Connection = "connecting";
  connectionSince: number;
  denied = "";
  mood: Mood = "idle";
  asks: Ask[] = [];
  agents: AgentCard[] = [];
  music: Music | null = null;
  musicAt = 0;
  timers: RunningTimer[] = [];
  /** Timers stopped here. Kept until the hub agrees, so a stop made while offline sticks. */
  stopped = new Set<string>();
  cards: InfoCard[] = [];
  problem: { message: string; until: number } | null = null;
  /** What the hub last said about each open panel. */
  musicPanel: MusicPanel | null = null;
  lights: LightsPanel | null = null;
  agentsPanel: AgentsPanel | null = null;
  weather: WeatherPanel | null = null;
  /** The hub's clock minus this device's clock. */
  private offset = 0;

  constructor(private clock: () => number) { this.connectionSince = clock(); }

  now() { return this.clock() + this.offset; }

  apply(message: HubMessage) {
    const now = this.now();
    switch (message.type) {
      case "welcome": {
        this.denied = "";
        const theirs = Date.parse(message.now);
        const gap = theirs - this.clock();
        // Ignore ordinary network delay, or the clock would twitch at every reconnect.
        if (Number.isFinite(gap)) this.offset = Math.abs(gap) > 1500 ? gap : 0;
        break;
      }
      case "denied": this.denied = clean(message.reason, 140) || "The hub said no."; break;
      case "mood": this.mood = message.mood; break;
      case "ask": {
        const expires = Date.parse(message.expiresAt);
        const ask: Ask = {
          id: message.ask, question: clean(message.question, 520), detail: clean(message.detail, 220),
          expiresAt: Number.isFinite(expires) ? expires : now + ASK_FALLBACK, askedAt: now, answer: null, hideAt: Infinity,
        };
        this.asks = [...this.asks.filter((a) => a.id !== ask.id), ask];
        break;
      }
      case "ask.closed":
        // An answer given here stays up a moment, so you can see it was taken.
        this.asks = this.asks.filter((a) => a.id !== message.ask || (a.answer !== null && a.hideAt > now));
        break;
      case "agents": this.setAgents(message.agents); break;
      case "panel":
        switch (message.panel) {
          case "music": this.musicPanel = message.state; this.setMusic(message.state.now); break;
          case "lights": this.lights = message.state; break;
          case "timers": this.setTimers(message.state.timers); break;
          case "agents": this.agentsPanel = message.state; this.setAgents(message.state.agents); break;
          case "weather": this.weather = message.state; break;
        }
        break;
      case "music": this.setMusic(message.music); break;
      case "timers": this.setTimers(message.timers); break;
      case "card": this.cards = [...this.cards.filter((c) => c.id !== message.card.id), message.card].slice(-6); break;
      case "card.clear": this.cards = this.cards.filter((c) => c.id !== message.id); break;
      case "problem": this.problem = { message: clean(message.message, 160), until: now + PROBLEM_SHOWS }; break;
    }
  }

  private setMusic(music: Music | null) { this.music = music; this.musicAt = this.now(); }
  private setAgents(agents: AgentCard[]) { this.agents = (Array.isArray(agents) ? agents : []).slice(0, 30); }
  private setTimers(timers: Timer[]) {
    const now = this.now(), seen = new Map(this.timers.map((t) => [t.id, t.seenAt]));
    this.timers = (Array.isArray(timers) ? timers : [])
      .map((t) => ({
        id: t.id, label: clean(t.label, 60), endsAt: Date.parse(t.endsAt), seenAt: Date.parse(t.startedAt ?? "") || (seen.get(t.id) ?? now),
        leftMs: typeof t.pausedLeftMs === "number" ? t.pausedLeftMs : null,
      }))
      .filter((t) => t.leftMs !== null || Number.isFinite(t.endsAt))
      .sort((a, b) => this.left(a) - this.left(b));
    this.stopped.forEach((id) => { if (!this.timers.some((t) => t.id === id)) this.stopped.delete(id); });
  }

  left(timer: RunningTimer) { return timer.leftMs ?? timer.endsAt - this.now(); }
  liveTimers() { return this.timers.filter((t) => !this.stopped.has(t.id)); }

  /** Milliseconds into the song. */
  musicPosition() {
    const m = this.music;
    if (!m || !(m.durationMs > 0)) return 0;
    return Math.max(0, Math.min(m.durationMs, m.positionMs + (m.playing ? this.now() - this.musicAt : 0)));
  }

  /** Neediest first, so the one that wants you is never the one left out. */
  sortedAgents() {
    const order = { "needs-you": 0, failed: 1, working: 2, done: 3 };
    return [...this.agents].sort((a, b) => (order[a.status] ?? 2) - (order[b.status] ?? 2) || (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  }
}
