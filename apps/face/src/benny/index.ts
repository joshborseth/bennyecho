/** Benny himself. Everything else talks to him through this, whatever draws him. */
import type { Mood } from "../../../../packages/protocol/src/index";
import { openCat } from "./cat";
import type { Room } from "./roam";
import type { Track } from "./voice";

export type { Room } from "./roam";
export type { Track } from "./voice";
/** Something he says, at the moment it starts to sound. */
export interface Voice {
  /** The sound itself, one channel. Null: there is only text. */
  samples: Float32Array | null; rate: number; text: string;
  /** What `prepare` made of the sound. Without it his mouth goes along with the words instead of the sound. */
  track?: Track | null;
  /** How many seconds of it have been heard so far. */
  heard(): number;
  /** The last sentence of this answer. */
  last: boolean;
  /** A cat sound and not a sentence. */
  cat?: "meow" | "chirp" | "trill" | "purr";
}
export interface Benny {
  readonly mood: Mood;
  readonly fps: number;
  setMood(mood: Mood): void;
  setPurring(on: boolean): void;
  setMusic(on: boolean): void;
  /** 0 is day, 1 is night. */
  setNight(k: number): void;
  /** Where on the screen he may be right now. He goes there by himself. */
  setRoom(room: Room): void;
  /** Studies a sound beside the page, before it is played. */
  prepare(samples: Float32Array, rate: number): Promise<Track>;
  /** His face and body perform this. */
  say(voice: Voice): void;
  /** Quiet, in the middle of a word if need be. */
  hush(): void;
  /** How loud the person talking to him is, 0 to 1. */
  hear(level: number): void;
  /** Is he at this point of the page? */
  at(x: number, y: number): boolean;
  /** A finger strokes him here. Null: it is gone. */
  stroke(at: { x: number; y: number } | null): void;
  /** Someone touched the screen or spoke: look up, wake up. */
  stir(): void;
}
export interface BennyOptions {
  /** Draw one settled frame and hold it, for screenshots. */
  still?: boolean;
  beforeFrame?(seconds: number): void;
}
export const openBenny = (canvas: HTMLCanvasElement, options: BennyOptions = {}): Promise<Benny> => openCat(canvas, options);
