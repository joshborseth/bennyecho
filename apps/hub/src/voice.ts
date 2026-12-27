import { z } from "zod";
import { log, reason } from "./log.ts";

const Transcript = z.object({
  text: z.string(),
  confidence: z.number().catch(0),
  /** Either a yes or no, or how likely it is that nobody spoke. */
  noSpeech: z.union([z.boolean(), z.number().transform((chance) => chance > 0.6)]).catch(false),
});
export type Transcript = z.infer<typeof Transcript>;

const MAX_HINTS = 60;
const MAX_AUDIO = 8_000_000;
/** After a failure, sentences go out as text at once instead of each one waiting for the same failure. */
const REST_MS = 10_000;

/** The voice service. Everything here answers null when it is down, and Benny carries on in writing. */
export class Voice {
  private downUntil = 0;

  constructor(
    private readonly url: string,
    private readonly waits: { readonly speak: number; readonly transcribe: number },
  ) {}

  async speak(text: string, signal: AbortSignal): Promise<Uint8Array | null> {
    if (Date.now() < this.downUntil) return null;
    const audio = await this.ask("speak", signal, async (limit) => {
      const response = await fetch(new URL("/speak", this.url), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
        signal: limit,
      });
      if (!response.ok) throw new Error(`answered ${response.status}`);
      const audio = new Uint8Array(await response.arrayBuffer());
      if (audio.length > MAX_AUDIO) throw new Error(`answered with ${audio.length} bytes`);
      return audio;
    });
    // Empty means it found nothing to say in there, which is no failure.
    return audio?.length === 0 ? null : audio;
  }

  /**
   * Always tried: unlike a sentence, there is no other way to know what he said.
   * `hints` are names he may say, so they are spelled right.
   */
  async transcribe(pcm: Uint8Array<ArrayBuffer>, hints: readonly string[], signal: AbortSignal): Promise<Transcript | null> {
    return this.ask("transcribe", signal, async (limit) => {
      const url = new URL("/transcribe", this.url);
      hints.slice(0, MAX_HINTS).forEach((hint) => url.searchParams.append("hint", hint));
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: pcm,
        signal: limit,
      });
      if (!response.ok) throw new Error(`answered ${response.status}`);
      return Transcript.parse(await response.json());
    });
  }

  private async ask<T>(what: "speak" | "transcribe", signal: AbortSignal, run: (limit: AbortSignal) => Promise<T>): Promise<T | null> {
    try {
      const answer = await run(AbortSignal.any([signal, AbortSignal.timeout(this.waits[what])]));
      this.downUntil = 0;
      return answer;
    } catch (error) {
      if (signal.aborted) return null;
      this.downUntil = Date.now() + REST_MS;
      log.warn("voice.failed", { what, error: reason(error) });
      return null;
    }
  }
}
