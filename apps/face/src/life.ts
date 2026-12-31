/** What Benny does by himself: which mood wins, petting, and dozing off. */
import type { Mood } from "../../../packages/protocol/src/index";
import { localTime } from "./clock";
import type { Benny } from "./benny";
import type { Speaker } from "./speaker";

export interface LifeInput {
  hubMood: Mood; listening: boolean; speaking: boolean;
  /** Seconds since anyone touched him or spoke to him. */
  quiet: number;
  petting: boolean; night: boolean; music: boolean;
}
const DOZE_DAY = 15 * 60, DOZE_NIGHT = 90;

export function chooseMood(i: LifeInput): Mood {
  if (i.listening) return "listening";
  if (i.speaking) return "talking";
  if (i.petting) return "happy";
  if (i.hubMood !== "idle" && i.hubMood !== "listening" && i.hubMood !== "talking") return i.hubMood;
  if (!i.music && i.quiet > (i.night ? DOZE_NIGHT : DOZE_DAY)) return "sleepy";
  return "idle";
}

export const isNight = (d: Date) => d.getHours() >= 22 || d.getHours() < 7;

export class Life {
  hubMood: Mood = "idle";
  listening = false;
  music = false;
  private touched = performance.now();
  private petUntil = 0;
  private drag: { x: number; y: number; distance: number; pet: boolean } | null = null;

  constructor(private benny: Benny, private speaker: Speaker, private onTap: () => void, surface: HTMLElement) {
    surface.addEventListener("pointerdown", (e) => {
      this.speaker.wake();
      this.stir();
      // He walks behind the buttons, so a tap on a button is never a tap on him.
      if (!(e.target as Element).closest("button") && this.benny.at(e.clientX, e.clientY)) this.drag = { x: e.clientX, y: e.clientY, distance: 0, pet: false };
    });
    window.addEventListener("pointermove", (e) => {
      if (!this.drag) return;
      this.drag.distance += Math.hypot(e.clientX - this.drag.x, e.clientY - this.drag.y);
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
      if (this.drag.distance < 70) return;
      this.drag.pet = true;
      this.petUntil = performance.now() + 3500;
      this.benny.stroke({ x: e.clientX, y: e.clientY });
      void this.speaker.cat("purr", 4);
    });
    const end = () => { this.benny.stroke(null); if (this.drag && !this.drag.pet && this.drag.distance < 24) this.onTap(); this.drag = null; };
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", () => { this.drag = null; this.benny.stroke(null); });
  }

  /** Someone is here. */
  stir() { this.touched = performance.now(); this.benny.stir(); }

  update() {
    const now = performance.now();
    if (this.listening || this.speaker.speaking) this.touched = now;
    this.benny.setMood(chooseMood({
      hubMood: this.hubMood, listening: this.listening, speaking: this.speaker.speaking, quiet: (now - this.touched) / 1000,
      petting: now < this.petUntil, night: isNight(localTime(Date.now())), music: this.music,
    }));
  }

}
