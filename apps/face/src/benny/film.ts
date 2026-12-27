/**
 * Benny's clips and one video decoder that plays them back to back. Changing what he does is only a different next picture
 * in the same queue, so there is no gap (measured on the Echo, see docs/ARCHITECTURE.md).
 */
import type { ClipInfo, Clips } from "./roam";

export interface Info { size: number; fps: number; /** Where his feet are in the picture. */ feet: [number, number]; unit: number; clips: Clips }
interface Chunk { data: Uint8Array; key: boolean }
export interface Picture<T> { frame: VideoFrame; index: number; clip: T; turn: number }

/** Splits a raw H.264 file into pictures. Each begins with an access unit delimiter; its start code can be 3 or 4 bytes. */
export function split(b: Uint8Array): Chunk[] {
  const cuts: number[] = [];
  for (let i = 0; i + 3 < b.length; i++) if (!b[i] && !b[i + 1] && b[i + 2] === 1 && (b[i + 3] & 31) === 9) cuts.push(i);
  return cuts.map((c, i) => {
    const data = b.subarray(c, cuts[i + 1] ?? b.length);
    let key = false;
    for (let j = 0; j < Math.min(data.length - 4, 4000) && !key; j++) key = !data[j] && !data[j + 1] && data[j + 2] === 1 && (data[j + 3] & 31) === 5;
    return { data, key };
  });
}

export async function loadClips(base: string) {
  const answer = await fetch(`${base}benny.json`).catch(() => null);
  if (!answer?.ok || !answer.headers.get("content-type")?.includes("json")) return null;
  const info = (await answer.json()) as Info, chunks = new Map<string, Chunk[]>();
  await Promise.all(Object.entries(info.clips).map(async ([name, clip]: [string, ClipInfo]) => {
    const file = await fetch(`${base}${name}.h264`), all = split(new Uint8Array(await file.arrayBuffer()));
    if (all.length === clip.frames && all[0]?.key) chunks.set(name, all); else console.error(`clip ${name}: ${all.length} pictures, expected ${clip.frames}`);
  }));
  for (const name of Object.keys(info.clips)) if (!chunks.has(name)) delete info.clips[name];
  return chunks.size ? { info, chunks } : null;
}

const AHEAD = 3;
/** Feeds the decoder a few pictures ahead. `next` says which clip comes after this one. */
export class Reel<T extends { clip: string }> {
  readonly ready: Picture<T>[] = [];
  broken = false;
  private decoder: VideoDecoder | null = null;
  private clip: T | null = null;
  private index = 0;
  private turn = 0;
  private serial = 0;
  private waiting = 0;
  private about = new Map<number, { clip: T; index: number; turn: number }>();

  constructor(private chunks: Map<string, Chunk[]>, private info: Info, private next: () => T) { this.open(); }

  private open() {
    const decoder: VideoDecoder = new VideoDecoder({
      output: (frame) => {
        const a = this.about.get(frame.timestamp);
        this.about.delete(frame.timestamp);
        if (decoder !== this.decoder || !a) return frame.close();
        this.waiting--;
        if (a.turn < this.turn) frame.close(); else this.ready.push({ frame, ...a });
        this.feed();
      },
      // Android can take the decoder away; the next clip starts with a new one.
      error: (e) => { console.error("decoder", e); if (decoder === this.decoder) { this.decoder = null; this.broken = true; } },
    });
    decoder.configure({ codec: "avc1.640028", codedWidth: this.info.size * 2, codedHeight: this.info.size, optimizeForLatency: true, hardwareAcceleration: "prefer-hardware" });
    this.decoder = decoder;
    this.broken = false;
    this.waiting = 0;
    this.about.clear();
  }

  /** Throws away what is not shown yet; the next picture is the start of whatever `next` says now. */
  cut() {
    this.turn++;
    for (const p of this.ready.splice(0)) p.frame.close();
    this.clip = null;
    this.feed();
  }
  feed() {
    if (this.broken) { for (const p of this.ready.splice(0)) p.frame.close(); this.clip = null; this.open(); }
    while (this.decoder?.state === "configured" && this.waiting + this.ready.length < AHEAD) {
      if (!this.clip || this.index >= this.chunks.get(this.clip.clip)!.length) { this.clip = this.next(); this.index = 0; }
      const chunk = this.chunks.get(this.clip.clip)![this.index], timestamp = Math.round((this.serial++ * 1e6) / this.info.fps);
      this.about.set(timestamp, { clip: this.clip, index: this.index++, turn: this.turn });
      this.waiting++;
      this.decoder.decode(new EncodedVideoChunk({ type: chunk.key ? "key" : "delta", timestamp, data: chunk.data }));
    }
  }
}
