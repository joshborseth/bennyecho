/**
 * Where Benny goes and how he sits there. No drawing and no clock of its own, so it can be tested.
 * Places are where his feet are, in pixels of the 1280 x 800 screen; `s` is his size there (1: about 480 pixels tall).
 */
import type { Mood } from "../../../../packages/protocol/src/index";
import type { Stand } from "./puppet";
import { clamp, mix, smooth } from "./spring";
import { Stance } from "./stance";

export interface Spot { x: number; y: number; s: number }
/** Where he may be. The floor is an area, nearer is lower and larger. A ledge is the top of something he can sit on. */
export interface Room { floor: { left: number; right: number }; ledge?: { left: number; right: number; y: number; s: number } | null }

export const FLOOR: Room = { floor: { left: 730, right: 1060 } };
const BACK = 706, FRONT = 784, /** Lying down he is long, and further to the right he would be under the microphone button. */ BED = { left: 790, right: 868 };
/** His size at a height on the floor. */
export const sizeAt = (y: number) => 0.74 + ((y - BACK) / (FRONT - BACK)) * 0.32;
const between2 = (a: Spot, b: Spot, u: number): Spot => ({ x: mix(a.x, b.x, u), y: mix(a.y, b.y, u), s: mix(a.s, b.s, u) });

interface Trip { from: Spot; to: Spot; side: "" | "L"; how: "walk" | "leap"; /** Steps of a walk. */ steps: number; done: number; speed: number; t: number; end: number }

export class Roamer {
  mood: Mood = "idle"; music = false;
  room: Room = FLOOR;
  readonly stance = new Stance("sit");
  spot: Spot;
  /** Over the floor, in pixels. */
  lift = 0;
  /** Where he is in a step; whole numbers and a half are standing. */
  phase = 0.5;
  stretch = 1;
  /** He is squeezed before he jumps and when he lands. */
  squash = 0;
  private trip: Trip | null = null; private t = 0; private rest: number; private stretching = -1; private sleepyAt = -1; private lounge: Stand = "sit"; private loungeAt = 0; private up = false;

  /** `pace`: how many pixels one full step is at size 1. */
  constructor(private pace: number, start: Spot, private random: () => number = Math.random) { this.spot = start; this.rest = this.between(6, 14); this.loungeAt = this.between(40, 80); }

  get moving() { return this.trip !== null || this.stretching >= 0; }
  /** Which way he is about to go: his eyes go there first. */
  get heading(): -1 | 0 | 1 { return this.trip ? (this.trip.side ? -1 : 1) : 0; }
  /** With people he sits; alone he may make himself comfortable. */
  private get wanted() { return this.mood !== "idle" && this.mood !== "sleepy"; }

  /** `free`: his paws are down and nothing keeps him where he is. */
  update(dt: number, free = true) {
    this.t += dt; this.squash = 0;
    const { stance } = this;
    if (this.trip) this.travelOn(dt);
    else if (this.stretching >= 0) this.stretchOn(dt);
    else {
      if (this.mood === "sleepy") { if (this.sleepyAt < 0) this.sleepyAt = this.t; } else { if (this.sleepyAt >= 0) { this.up = stance.at === "curl" || stance.at === "wake"; this.loungeAt = this.t + this.between(30, 60); this.lounge = "sit"; } this.sleepyAt = -1; }
      if (free) this.decide();
    }
    stance.speed = this.wanted ? 1.3 : stance.goal === "curl" ? 0.5 : stance.goal === "lie" ? 0.8 : 0.95;
    stance.update(dt);
  }

  private decide() {
    const { stance } = this;
    if (this.sleepyAt >= 0) { if (this.toBed()) return; const long = this.t - this.sleepyAt; stance.goal = long > 14 || stance.at === "curl" ? "curl" : "lie"; return; }
    if (stance.is("sit") && !this.allowed(this.spot)) { const to = this.pick("floor"); if (to && this.travel(to)) return; }
    if (this.wanted) { stance.goal = "sit"; this.rest = this.t + this.between(9, 20); this.loungeAt = this.t + this.between(35, 80); this.lounge = "sit"; this.up = false; return; }
    // By himself: sit, lie down for a while, go somewhere, stretch.
    if (this.t > this.loungeAt && !this.music) { this.lounge = this.lounge === "sit" ? (this.random() < 0.6 ? "lie" : "half") : "sit"; this.loungeAt = this.t + (this.lounge === "sit" ? this.between(45, 110) : this.between(25, 60)); this.rest = Math.max(this.rest, this.t + this.between(5, 12)); }
    if (this.lounge !== "sit" && this.toBed()) return;
    stance.goal = this.lounge;
    if (!stance.is("sit") || this.lounge !== "sit") return;
    if (this.up) { this.up = false; if (this.random() < 0.75 && this.fits()) { this.stretching = 0; return; } }
    if (this.t > this.rest) {
      this.rest = this.t + this.between(14, 40);
      if (this.random() < 0.12 && this.fits()) { this.stretching = 0; return; }
      const l = this.room.ledge, here = this.onLedge(this.spot), to = this.pick(l && this.random() < (here ? (l.right - l.left > 200 ? 0.6 : 0) : 0.4) ? "ledge" : "floor");
      if (to) this.travel(to);
    }
  }
  /** Before he lies down he goes where there is room for it. */
  private toBed() {
    const { x, y } = this.spot; if (!this.stance.is("sit") || (y >= BACK - 3 && x >= BED.left - 20 && x <= BED.right + 8)) return false;
    const to = this.between(BACK + 40, FRONT); return this.travel({ x: this.between(BED.left, BED.right), y: to, s: sizeAt(to) });
  }
  /** Fast asleep already, as if he had been for a while. */
  sleep(at: Spot) { this.spot = at; this.stance.at = this.stance.goal = "curl"; }
  private between(a: number, b: number) { return a + this.random() * (b - a); }
  /** The long stretch needs room on both sides. */
  private fits() { return !this.onLedge(this.spot) && this.spot.x > 640 && this.spot.x < 1000; }

  // WHERE
  onLedge(p: Spot) { const l = this.room.ledge; return !!l && Math.abs(p.y - l.y) < 3 && p.x > l.left - 30 && p.x < l.right + 30; }
  allowed(p: Spot) { const f = this.room.floor; return this.onLedge(p) || (p.y >= BACK - 3 && p.x >= f.left - 40 && p.x <= f.right + 40); }
  private pick(kind: "floor" | "ledge"): Spot | null {
    const l = this.room.ledge, f = this.room.floor;
    // The far end from where he is, so it is worth the walk.
    const across = (a: number, b: number) => (this.spot.x > (a + b) / 2 ? this.between(a, a + Math.min(60, b - a)) : this.between(Math.max(a, b - 60), b));
    if (kind === "ledge") return l ? { x: across(l.left, l.right), y: l.y, s: l.s } : null;
    const x = across(f.left, f.right), y = this.between(BACK + 24, FRONT);
    return { x, y, s: sizeAt(y) };
  }

  // HOW HE GETS THERE
  travel(to: Spot): boolean {
    const from = this.spot, side = to.x < from.x ? "L" : "", level = (from.y >= BACK - 3 && to.y >= BACK - 3) || (this.onLedge(from) && this.onLedge(to));
    if (level) {
      // A whole number of steps, each a little longer or shorter, so that his paws never slide.
      const long = Math.abs(to.x - from.x) / (this.pace * (from.s + to.s) / 2), steps = Math.max(1, Math.round(long)); if (long < 0.62) return false;
      this.trip = { from, to, side, how: "walk", steps, done: 0, speed: 0, t: 0, end: steps };
    } else this.trip = { from, to, side, how: "leap", steps: 0, done: 0, speed: 0, t: -1, end: 0 };
    this.stance.goal = this.trip.how === "walk" ? `walk${side}` : `quarter${side}`;
    return true;
  }
  private travelOn(dt: number) {
    const trip = this.trip!, { stance } = this, { from, to, side } = trip;
    if (trip.how === "walk") {
      // Called on the way: he stops at the next half step.
      if (this.wanted || !this.allowed(to)) trip.end = Math.min(trip.end, Math.ceil(trip.done * 2 + 0.3) / 2);
      if (trip.done >= trip.end) { this.phase = 0.5; this.arrive(); return; }
      if (!stance.is(`walk${side}`)) { if (this.wanted && trip.done === 0) this.arrive(); return; }
      const left = trip.end - trip.done, fast = this.wanted ? 1.25 : 1.02;
      trip.speed += clamp(Math.min(fast, 0.22 + 2.6 * left) - trip.speed, -4 * dt, 2.8 * dt);
      trip.done = Math.min(trip.end, trip.done + trip.speed * dt); if (trip.end - trip.done < 1e-3) trip.done = trip.end;
      this.spot = between2(from, to, trip.done / trip.steps); this.phase = 0.5 + trip.done;
      return;
    }
    if (trip.t < 0) { if (this.wanted && this.allowed(from)) { this.arrive(); return; } if (stance.is(`quarter${side}`)) trip.t = 0; return; }
    // Down, off, through the air, down again.
    trip.t += dt; const crouch = 0.24, far = Math.hypot(to.x - from.x, to.y - from.y), air = 0.42 + far * 0.00035, land = trip.t - crouch - air, u = clamp((trip.t - crouch) / air), high = 46 + Math.max(0, from.y - to.y) * 0.16 + Math.abs(to.x - from.x) * 0.1;
    this.squash = land < 0 ? 0.12 * smooth(0, crouch * 0.8, trip.t) * smooth(crouch + 0.05, crouch - 0.02, trip.t) - 0.07 * smooth(crouch, crouch + 0.08, trip.t) * smooth(air + crouch, air * 0.6 + crouch, trip.t) : 0.11 * Math.exp(-land * 9) * Math.cos(land * 17);
    this.spot = between2(from, to, u); this.lift = high * 4 * u * (1 - u);
    if (land > 0.16) { this.lift = 0; this.arrive(); }
  }
  private arrive() { this.trip = null; this.stance.goal = "sit"; this.rest = Math.max(this.rest, this.t + this.between(6, 14)); }
  private stretchOn(dt: number) {
    const { stance } = this, long = 2.1;
    if (this.stretching === 0) { if (this.wanted) { this.stretching = -1; return; } stance.goal = "stretch"; if (stance.is("stretch")) this.stretching = 0.001; this.stretch = 0.5; return; }
    this.stretching += dt; const u = this.stretching;
    this.stretch = 0.5 + 0.78 * smooth(0, 0.8, u) + 0.05 * Math.sin(u * 9) * smooth(0.5, 0.9, u) * smooth(1.7, 1.2, u) - 0.5 * smooth(1.5, long, u);
    if (u > long || this.wanted) { this.stretching = -1; stance.goal = "sit"; }
  }
}
