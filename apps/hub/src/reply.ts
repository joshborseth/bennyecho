import type { HubMessage } from "@benny/protocol";
import { Sentences, splitSentences } from "./sentences.ts";
import { forSpeech } from "./text.ts";
import type { Voice } from "./voice.ts";

/** Kokoro says about 15 letters a second. */
const LETTER_MS = 66;
/** Sentences being voiced at once. More would only pile up work he may interrupt. */
const AHEAD = 2;

interface Line {
  readonly text: string;
  audio: Promise<Uint8Array | null> | null;
}

/** One spoken answer: sentences go in as they are written, and out in order with their sound. */
export class Reply {
  private readonly sentences = new Sentences();
  private readonly lines: Line[] = [];
  private readonly sent: { text: string; at: number }[] = [];
  private ended = false;
  private isOut = false;
  private wake: () => void = () => {};
  private readonly pumping: Promise<void>;
  firstSentenceAt: number | null = null;

  constructor(
    private readonly turn: string,
    private readonly voice: Voice,
    private readonly send: (message: HubMessage, audio?: Uint8Array) => void,
    private readonly signal: AbortSignal,
    private readonly onFirst: () => void,
  ) {
    signal.addEventListener("abort", () => this.wake());
    this.pumping = this.pump();
  }

  get isEmpty(): boolean {
    return this.lines.length === 0;
  }

  /** All of it is on its way to the screen. */
  get isSent(): boolean {
    return this.isOut;
  }

  get text(): string {
    return this.lines.map((line) => line.text).join(" ");
  }

  /** Streamed words from Claude. */
  write(text: string): void {
    this.sentences.push(text).forEach((sentence) => this.add(forSpeech(sentence)));
  }

  /** The end of a block of streamed words: what is left is a sentence too. */
  flush(): void {
    this.sentences.end().forEach((sentence) => this.add(forSpeech(sentence)));
  }

  /** The hub's own words, spoken exactly as they are. */
  say(text: string): void {
    splitSentences(text).forEach((sentence) => this.add(sentence));
  }

  /** Resolves when everything was sent, or he was interrupted. */
  async end(): Promise<void> {
    this.flush();
    this.ended = true;
    this.wake();
    await this.pumping;
  }

  /** When the last sentence will be over, judging by its length. */
  get overAt(): number {
    return this.timeline().at(-1)?.until ?? Date.now();
  }

  /** What he had said by now, or null if he had said all of it. */
  heardByNow(): string | null {
    const heard = this.timeline().filter((line) => line.from < Date.now());
    if (this.ended && heard.length === this.lines.length && this.overAt <= Date.now() + 700) return null;
    return heard.map((line) => line.text).join(" ");
  }

  private timeline(): { text: string; from: number; until: number }[] {
    let free = 0;
    return this.sent.map(({ text, at }) => {
      const from = Math.max(at, free);
      free = from + text.length * LETTER_MS;
      return { text, from, until: free };
    });
  }

  private add(text: string): void {
    if (this.signal.aborted || !/[\p{L}\p{N}]/u.test(text)) return;
    this.firstSentenceAt ??= Date.now();
    this.lines.push({ text, audio: null });
    this.wake();
  }

  private async pump(): Promise<void> {
    for (let at = 0; !this.signal.aborted; at++) {
      while (at >= this.lines.length && !this.ended && !this.signal.aborted) {
        await new Promise<void>((resolve) => (this.wake = resolve));
      }
      const line = this.lines[at];
      if (line === undefined) break;
      const audio = await this.voiced(at);
      if (this.signal.aborted) return;
      if (at === 0) this.onFirst();
      const last = this.ended && at === this.lines.length - 1;
      this.isOut = last;
      this.send({ type: "say", turn: this.turn, seq: at, text: line.text, audio: audio !== null, last }, audio ?? undefined);
      this.sent.push({ text: line.text, at: Date.now() });
      if (last) return;
    }
    // The last sentence had left before anyone knew it was the last.
    if (!this.signal.aborted && this.lines.length > 0) {
      this.isOut = true;
      this.send({ type: "say", turn: this.turn, seq: this.lines.length, text: "", audio: false, last: true });
    }
  }

  /** The sound of one line. Asks for the next ones too, as they come in, while this one is being made. */
  private async voiced(at: number): Promise<Uint8Array | null> {
    const start = () => {
      for (const line of this.lines.slice(at, at + AHEAD)) line.audio ??= this.voice.speak(line.text, this.signal);
    };
    start();
    const audio = this.lines[at]?.audio ?? Promise.resolve(null);
    let isDone = false;
    void audio.then(() => {
      isDone = true;
      this.wake();
    });
    while (!isDone && !this.signal.aborted) {
      await new Promise<void>((resolve) => (this.wake = resolve));
      start();
    }
    return this.signal.aborted ? null : audio;
  }
}
