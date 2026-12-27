/** The conversation along the bottom: what was heard, a pause to think, then his words one sentence at a time. */
import type { HubMessage } from "../../../../packages/protocol/src/index";
import { clean } from "./dom";

type Say = Extract<HubMessage, { type: "say" }>;
export type Phase = "none" | "listening" | "thinking" | "talking";

/** How long the last sentence stays after it is spoken. */
const LINGER = 2600;
/** How long to hold a sentence when more of the reply is still to come. */
const PATIENCE = 20_000;
/** With no reply at all, thinking gives up and clears itself. */
const THINK_LIMIT = 45_000;
/** Kokoro speaks about 15 letters a second. */
const spoken = (text: string) => 450 + text.length * 66;

export class Talk {
  phase: Phase = "none";
  heard = "";
  caption = "";
  /** When something here next changes by itself. */
  until = Infinity;
  private queue: string[] = [];
  private turn = "";
  private dropped = "";
  private replyOver = false;
  private holding = false;
  /** True once the host says which sentence is being spoken. From then on nothing is guessed. */
  private led = false;

  constructor(private now: () => number) {}

  listen(on: boolean) {
    if (on) { this.clear(); this.phase = "listening"; } else if (this.phase === "listening") this.think();
  }

  hear(text: string, final: boolean) {
    this.heard = clean(text, 240);
    if (final && this.phase === "none" && this.heard) this.think();
  }

  mood(mood: string) {
    if (mood === "thinking" && this.phase === "none") this.think();
    if (mood === "idle" && this.phase === "thinking") this.clear();
  }

  say(message: Say) {
    if (this.led || this.phase === "listening" || message.turn === this.dropped) return;
    const fresh = message.turn !== this.turn;
    if (fresh) { this.turn = message.turn; this.queue = []; this.replyOver = false; }
    const text = clean(message.text, 1200);
    if (text) this.queue.push(text);
    if (message.last) this.replyOver = true;
    if (this.phase === "thinking" && !this.queue.length) { if (this.replyOver) this.clear(); return; }
    if (fresh || this.holding || this.phase !== "talking") this.advance();
  }

  /** The host's own word on what is being said right now; null when the reply is over. */
  speaking(text: string | null) {
    this.led = true;
    this.queue = [];
    if (this.phase === "listening") return;
    if (text !== null) { this.phase = "talking"; this.caption = clean(text, 1200); this.until = Infinity; }
    else if (this.phase === "talking") { this.replyOver = this.holding = true; this.until = this.now() + LINGER; }
  }

  /** Cut short from the screen: drop the rest of this reply, even sentences still on their way. */
  stop() { this.dropped = this.turn; this.clear(); }

  clear() {
    this.phase = "none";
    this.heard = this.caption = "";
    this.queue = [];
    this.holding = false;
    this.until = Infinity;
  }

  tick() {
    if (this.now() < this.until) return;
    if (this.phase === "talking" && !this.holding) this.advance();
    else this.clear();
  }

  private think() { this.phase = "thinking"; this.caption = ""; this.until = this.now() + THINK_LIMIT; }

  /** Show the next sentence, or hold the last one for a moment. */
  private advance() {
    const text = this.queue.shift();
    if (text !== undefined) {
      this.phase = "talking";
      this.caption = text;
      this.holding = false;
      this.until = this.now() + spoken(text);
    } else if (this.phase === "talking") {
      this.holding = true;
      this.until = this.now() + (this.replyOver ? LINGER : PATIENCE);
    }
  }
}
