/** Plays his voice in order, tells his mouth how loud it is, and plays his cat sounds. */
import type { CatSound } from "../../../packages/protocol/src/index";

export interface SpeakerEvents { onSentence(text: string, first: boolean): void; onDone(turn: string): void; onPurr(on: boolean): void }
interface Item { turn: string; text: string; last: boolean; sound: Promise<AudioBuffer | null> }

export class Speaker {
  private context = new AudioContext();
  private voice = this.context.createGain();
  private meter = this.context.createAnalyser();
  private samples = new Uint8Array(512);
  private queue: Item[] = [];
  private current: { stop(): void } | null = null;
  private busy = false;
  private turn = "";
  private epoch = 0;
  private pretend = 0;
  private sounds = new Map<string, Promise<AudioBuffer | null>>();
  private purring: { source: AudioBufferSourceNode; gain: GainNode } | null = null;

  constructor(private events: SpeakerEvents, private soundFiles: Record<CatSound, string[]>) {
    this.meter.fftSize = 512;
    this.voice.connect(this.meter);
    this.meter.connect(this.context.destination);
  }

  get speaking() { return this.busy; }
  wake() { if (this.context.state === "suspended") void this.context.resume(); }

  /** 0 to 1, for his mouth. */
  level() {
    if (this.pretend) return 0.3 + 0.35 * Math.abs(Math.sin(performance.now() / 95)) * Math.abs(Math.sin(performance.now() / 260));
    if (!this.busy) return 0;
    this.meter.getByteTimeDomainData(this.samples);
    let sum = 0;
    for (const s of this.samples) sum += ((s - 128) / 128) ** 2;
    return Math.min(1, Math.sqrt(sum / this.samples.length) * 5.5);
  }

  say(turn: string, text: string, last: boolean, audio: ArrayBuffer | null) {
    this.wake();
    this.queue.push({ turn, text, last, sound: audio ? this.context.decodeAudioData(audio).catch(() => null) : Promise.resolve(null) });
    void this.next();
  }

  stop() {
    this.epoch++;
    this.queue = [];
    this.current?.stop();
    this.current = null;
    this.busy = false;
    this.pretend = 0;
  }

  private async next() {
    if (this.busy) return;
    const item = this.queue.shift();
    if (!item) return;
    this.busy = true;
    const epoch = this.epoch, sound = await item.sound;
    if (epoch !== this.epoch) return;
    if (item.text) { this.events.onSentence(item.text, item.turn !== this.turn); this.turn = item.turn; }
    const done = () => {
      if (epoch !== this.epoch) return;
      this.busy = false;
      this.pretend = 0;
      this.current = null;
      if (item.last) this.events.onDone(item.turn);
      void this.next();
    };
    if (sound) {
      const source = this.context.createBufferSource();
      source.buffer = sound;
      source.connect(this.voice);
      // If the sound device stands still, "ended" never comes, and he would seem to talk for ever.
      const late = setTimeout(() => { source.onended = null; done(); }, sound.duration * 1000 + 3000);
      source.onended = () => { clearTimeout(late); done(); };
      source.start();
      this.current = { stop: () => { clearTimeout(late); source.onended = null; source.stop(); } };
    } else {
      // No sound for this one: leave the words up long enough to read.
      this.pretend = item.text ? 1 : 0;
      const timer = setTimeout(done, item.text ? 500 + item.text.length * 55 : 0);
      this.current = { stop: () => clearTimeout(timer) };
    }
  }

  private load(url: string) {
    let sound = this.sounds.get(url);
    if (!sound) {
      sound = fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status))).then((b) => this.context.decodeAudioData(b)).catch(() => null);
      this.sounds.set(url, sound);
    }
    return sound;
  }

  async cat(sound: CatSound, seconds = 6) {
    this.wake();
    if (sound === "purr") return this.purr(seconds);
    const files = this.soundFiles[sound], buffer = files.length ? await this.load(files[Math.floor(Math.random() * files.length)]) : null;
    if (!buffer) return;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = 0.96 + Math.random() * 0.08;
    source.connect(this.voice);
    source.start();
    // His mouth follows the meow as well.
    const wasBusy = this.busy;
    if (!wasBusy) { this.busy = true; const epoch = this.epoch; source.onended = () => { if (epoch === this.epoch) { this.busy = false; void this.next(); } }; }
  }

  /** Purr for a while. Asking again keeps it going. */
  private purrUntil = 0;
  private async purr(seconds: number) {
    this.purrUntil = Math.max(this.purrUntil, performance.now() + seconds * 1000);
    if (this.purring) return;
    const file = this.soundFiles.purr[0], buffer = file ? await this.load(file) : null;
    if (this.purring) return;
    this.events.onPurr(true);
    const source = this.context.createBufferSource(), gain = this.context.createGain(), now = this.context.currentTime;
    if (buffer) { source.buffer = buffer; source.loop = true; }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.8, now + 0.8);
    source.connect(gain).connect(this.context.destination);
    source.start();
    this.purring = { source, gain };
    const check = () => {
      if (performance.now() < this.purrUntil) { setTimeout(check, 200); return; }
      const t = this.context.currentTime;
      gain.gain.cancelScheduledValues(t);
      gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
      source.stop(t + 1.3);
      this.purring = null;
      this.events.onPurr(false);
    };
    check();
  }
}
