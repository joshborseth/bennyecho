/** Reading a sentence takes longer than one picture may take. So it is done beside the page, before he begins to talk, and he never hesitates. */
import type { Track } from "./voice";
import { read } from "./voice";

export class Reader {
  private worker: Worker | null = null; private waiting = new Map<number, { samples: Float32Array; rate: number; done: (t: Track) => void }>(); private id = 0;
  constructor() {
    try {
      this.worker = new Worker(new URL("./reader.worker.ts", import.meta.url), { type: "module" });
      this.worker.onmessage = (e: MessageEvent<{ id: number; track: Track }>) => { this.waiting.get(e.data.id)?.done(e.data.track); this.waiting.delete(e.data.id); };
      this.worker.onerror = () => { this.worker = null; for (const w of this.waiting.values()) w.done(read(w.samples, w.rate)); this.waiting.clear(); };
    } catch { /* an old browser: read it here */ }
  }
  read(samples: Float32Array, rate: number): Promise<Track> {
    if (!this.worker) return Promise.resolve(read(samples, rate));
    return new Promise((done) => { this.waiting.set(++this.id, { samples, rate, done }); this.worker!.postMessage({ id: this.id, samples, rate }); });
  }
}
