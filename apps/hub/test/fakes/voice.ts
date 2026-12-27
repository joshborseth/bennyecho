/**
 * Stands in for the voice service. The "speech" a test sends is its text as bytes,
 * so what comes back from /transcribe is exactly what the hub passed on.
 */
export interface Spoken {
  readonly text: string;
  readonly confidence?: number;
  readonly noSpeech?: boolean;
}

export const speech = (spoken: Spoken): Uint8Array => {
  const words = new TextEncoder().encode(JSON.stringify(spoken));
  const pcm = new Uint8Array(Math.max(16_000, words.length + 2));
  pcm.set(words);
  return pcm;
};

/** Silence of the length Kokoro would take, as a WAV file. */
const wav = (text: string): Uint8Array => {
  const bytes = 2 * Math.round(24_000 * Math.min(0.1, text.length * 0.001));
  const file = Buffer.alloc(44 + bytes);
  file.write("RIFF", 0);
  file.writeUInt32LE(36 + bytes, 4);
  file.write("WAVEfmt ", 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(24_000, 24);
  file.writeUInt32LE(48_000, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write("data", 36);
  file.writeUInt32LE(bytes, 40);
  return new Uint8Array(file);
};

export class FakeVoice {
  readonly spoken: string[] = [];
  readonly hints: string[][] = [];
  isDown = false;
  speakMs = 0;
  transcribeMs = 0;
  private readonly server;

  constructor() {
    this.server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        const { pathname, searchParams } = new URL(request.url);
        if (this.isDown) return new Response("down", { status: 503 });
        if (pathname === "/health") return Response.json({ ok: true });
        if (pathname === "/speak") {
          const { text } = (await request.json()) as { text: string };
          this.spoken.push(text);
          await Bun.sleep(this.speakMs);
          return new Response(new Uint8Array(wav(text)), { headers: { "content-type": "audio/wav" } });
        }
        const pcm = new Uint8Array(await request.arrayBuffer());
        this.hints.push(searchParams.getAll("hint"));
        await Bun.sleep(this.transcribeMs);
        const end = pcm.indexOf(0);
        const { text, confidence = 0.95, noSpeech = false } = JSON.parse(new TextDecoder().decode(pcm.subarray(0, end))) as Spoken;
        return Response.json({ text, confidence, noSpeech });
      },
    });
  }

  get url(): string {
    return `http://127.0.0.1:${this.server.port}`;
  }
  async stop(): Promise<void> {
    await this.server.stop(true);
  }
}
