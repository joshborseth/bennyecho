/** Plays his voice in order, hands every sound to him at the moment it starts so that he can perform it, and plays his cat sounds. */
import type { CatSound } from "../../../packages/protocol/src/index";
import type { Track, Voice } from "./benny";

export interface SpeakerEvents { onSentence(text: string, first: boolean): void; onDone(turn: string): void; onSound(samples: Float32Array, rate: number): Promise<Track>; onPurr(on: boolean): void; onVoice(voice: Voice): void; onHush(): void }
interface Item { turn: string; text: string; last: boolean; sound: Promise<Sound | null> }
/** A sound, and what his face will do with it. */
interface Sound { buffer: AudioBuffer; track: Track | null }
/** He would rather start on time than know every word: after this many milliseconds he starts anyway. */
const STUDY = 300;

export class Speaker {
  private context = new AudioContext();
  private voice = this.context.createGain();
  private queue: Item[] = [];
  private current: { stop(): void } | null = null;
  private busy = false;
  private turn = "";
  private epoch = 0;
  private sounds = new Map<string, Promise<Sound | null>>();
  private purring: { source: AudioBufferSourceNode; gain: GainNode } | null = null;

  constructor(private events: SpeakerEvents, private soundFiles: Record<CatSound, string[]>) {
    this.voice.connect(this.context.destination);
  }

  get speaking() { return this.busy; }
  wake() { if (this.context.state === "suspended") void this.context.resume(); }

  /** How much of a sound that starts now has been heard. What the loudspeaker still holds back is not heard yet, so his lips wait for it. */
  private clock() { const c = this.context, from = c.currentTime; return () => c.currentTime - from - (c.outputLatency || c.baseLatency || 0); }

  say(turn: string, text: string, last: boolean, audio: ArrayBuffer | null) {
    this.wake();
    this.queue.push({ turn, text, last, sound: audio ? this.study(audio) : Promise.resolve(null) });
    void this.next();
  }

  /** Decodes a sound and has it read, while something else may still be playing. */
  private async study(audio: ArrayBuffer): Promise<Sound | null> {
    try {
      const buffer = await this.context.decodeAudioData(audio), late = new Promise<null>((r) => setTimeout(() => r(null), STUDY));
      return { buffer, track: await Promise.race([this.events.onSound(buffer.getChannelData(0), buffer.sampleRate).catch(() => null), late]) };
    } catch { return null; }
  }

  stop() {
    this.epoch++;
    this.queue = [];
    this.current?.stop();
    this.current = null;
    this.busy = false;
    this.events.onHush();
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
      this.current = null;
      if (!this.queue.length || !item.text) this.events.onHush();
      if (item.last) this.events.onDone(item.turn);
      void this.next();
    };
    if (sound) {
      const source = this.context.createBufferSource();
      source.buffer = sound.buffer;
      source.connect(this.voice);
      // If the sound device stands still, "ended" never comes, and he would seem to talk for ever.
      const late = setTimeout(() => { source.onended = null; done(); }, sound.buffer.duration * 1000 + 3000);
      source.onended = () => { clearTimeout(late); done(); };
      source.start();
      this.events.onVoice({ samples: sound.buffer.getChannelData(0), rate: sound.buffer.sampleRate, track: sound.track, text: item.text, heard: this.clock(), last: item.last });
      this.current = { stop: () => { clearTimeout(late); source.onended = null; source.stop(); } };
    } else {
      // No sound for this one: leave the words up long enough to read.
      if (item.text) { const from = performance.now(); this.events.onVoice({ samples: null, rate: 0, text: item.text, heard: () => (performance.now() - from) / 1000, last: item.last }); }
      const timer = setTimeout(done, item.text ? 500 + item.text.length * 55 : 0);
      this.current = { stop: () => clearTimeout(timer) };
    }
  }

  private load(url: string) {
    let sound = this.sounds.get(url);
    if (!sound) {
      sound = fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status))).then((b) => this.study(b)).catch(() => null);
      this.sounds.set(url, sound);
    }
    return sound;
  }

  async cat(sound: CatSound, seconds = 6) {
    this.wake();
    if (sound === "purr") return this.purr(seconds);
    const files = this.soundFiles[sound], heardAs = files.length ? await this.load(files[Math.floor(Math.random() * files.length)]) : null;
    if (!heardAs) return;
    const source = this.context.createBufferSource(), { buffer, track } = heardAs;
    source.buffer = buffer;
    source.playbackRate.value = 0.96 + Math.random() * 0.08;
    source.connect(this.voice);
    source.start();
    // His mouth follows the meow as well.
    const wasBusy = this.busy, speed = source.playbackRate.value, heard = this.clock();
    if (!wasBusy) { this.events.onVoice({ samples: buffer.getChannelData(0), rate: buffer.sampleRate, track, text: "", heard: () => heard() * speed, last: true, cat: sound }); this.busy = true; const epoch = this.epoch; source.onended = () => { if (epoch === this.epoch) { this.busy = false; this.events.onHush(); void this.next(); } }; }
  }

  /** Purr for a while. Asking again keeps it going. */
  private purrUntil = 0;
  private async purr(seconds: number) {
    this.purrUntil = Math.max(this.purrUntil, performance.now() + seconds * 1000);
    if (this.purring) return;
    const file = this.soundFiles.purr[0], buffer = file ? (await this.load(file))?.buffer : null;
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
