/** Benny himself. Everything else talks to him through this, whatever draws him. */
import type { Mood } from "../../../../packages/protocol/src/index";
import { openCat } from "./cat";
import type { Room } from "./roam";

export type { Room } from "./roam";
export interface Benny {
  readonly mood: Mood;
  readonly fps: number;
  setMood(mood: Mood): void;
  setPurring(on: boolean): void;
  /** 0 is day, 1 is night. */
  setNight(k: number): void;
  /** Where on the screen he may be right now. He goes there by himself. */
  setRoom(room: Room): void;
  /** Is he at this point of the page? */
  at(x: number, y: number): boolean;
  /** Someone touched the screen or spoke: look up, wake up. */
  stir(): void;
}
export interface BennyOptions {
  /** Draw one settled frame and hold it, for screenshots. */
  still?: boolean;
  beforeFrame?(seconds: number): void;
}
export const openBenny = (canvas: HTMLCanvasElement, options: BennyOptions = {}): Promise<Benny> => openCat(canvas, options);
