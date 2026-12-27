/**
 * What Benny does next and where. No drawing and no clock of its own, so it can be tested.
 *
 * Every clip starts and ends in the pose the next one needs: sitting, walking, lying, listening or being petted.
 * Places are where his feet are, in pixels of the 1280 x 800 screen; `s` is his size there (1: about 480 pixels tall).
 */
import type { Mood } from "../../../../packages/protocol/src/index";

export interface Spot { x: number; y: number; s: number }
/** Where he may be. The floor is an area, nearer is lower and larger. A ledge is the top of something he can sit on. */
export interface Room { floor: { left: number; right: number }; ledge?: { left: number; right: number; y: number; s: number } | null }
export interface ClipInfo { frames: number; loop: boolean; path?: number[] | null; air?: [number, number] }
export type Clips = Record<string, ClipInfo>;
type Pose = "sit" | "walk" | "lie" | "heed" | "bliss";
export interface Step { clip: string; frames: number; place(frame: number): Spot }

export const FLOOR: Room = { floor: { left: 730, right: 1060 } };
const BACK = 706, FRONT = 784;
/** His size at a height on the floor. */
export const sizeAt = (y: number) => 0.74 + ((y - BACK) / (FRONT - BACK)) * 0.32;
const mix = (a: Spot, b: Spot, u: number): Spot => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, s: a.s + (b.s - a.s) * u });
const far = (c: ClipInfo) => Math.abs(c.path?.at(-1) ?? 0);

export class Roamer {
  mood: Mood = "idle";
  room: Room = FLOOR;
  pose: Pose = "sit";
  /** Where he will be when everything planned so far has been shown. */
  spot: Spot;
  private plan: { step: Step; pose: Pose; spot: Spot }[] = [];
  private rest = 0;
  private last = "";
  private trip: { heading: "L" | "R"; stretch: number } | null = null;

  /** `unit`: how many pixels one step of `path` is at size 1. */
  constructor(private clips: Clips, private unit: number, start: Spot, private random: () => number = Math.random) { this.spot = start; this.rest = this.between(1, 3); }

  /** The next clip. Called a few pictures before it is needed. */
  next(): Step {
    if (!this.plan.length) this.decide();
    const p = this.plan.shift()!;
    this.pose = p.pose;
    this.spot = p.spot;
    if (!this.plan.length) this.trip = null;
    return p.step;
  }

  /** Sitting still and asked for something else: may what is playing be cut short? On his feet he first finishes the step. */
  get cuttable() { return this.pose !== "walk" && !this.trip; }

  /** On his way and wanted: stop at the next step instead of going all the way. */
  halt() {
    if (this.pose !== "walk" || !this.trip || !this.clips[`stop${this.trip.heading}`]) return;
    const { heading, stretch } = this.trip, stop = this.clips[`stop${heading}`], a = this.spot, dx = far(stop) * this.unit * a.s * stretch * (heading === "L" ? -1 : 1);
    this.plan = [];
    this.go(`stop${heading}`, "sit", a, { ...a, x: a.x + dx }, 0, far(stop));
  }

  private decide() {
    const want = this.want(), sitting = this.pose === "sit";
    if (this.pose === "lie") return want === "lie" ? this.stay("sleep", "lie") : this.stay("getup", "sit");
    if (this.pose === "heed") return want === "heed" ? this.stay("listen", "heed") : this.stay("listen_out", "sit");
    if (this.pose === "bliss") return want === "bliss" ? this.stay("happy", "bliss") : this.stay("happy_out", "sit");
    if (sitting && !this.allowed(this.spot)) { const to = this.pick("floor"); if (to && this.travel(to)) return; }
    if (want === "heed") return this.stay("listen_in", "heed");
    if (want === "bliss") return this.stay("happy_in", "bliss");
    if (want === "talk") return this.stay(this.other(["talk1", "talk2", "talk3", "talk4"]), "sit");
    if (want === "lie") return this.stay("lie", "lie");
    if (this.mood !== "thinking" && this.rest-- <= 0) {
      this.rest = this.between(2, 7);
      const l = this.room.ledge, up = this.onLedge(this.spot), to = this.pick(l && this.random() < (up ? (l.right - l.left > 200 ? 0.6 : 0) : 0.45) ? "ledge" : "floor");
      if (to && this.travel(to)) return;
    }
    this.stay(this.mood === "thinking" && this.clips.idle3 ? "idle3" : this.other(["idle1", "idle2", "idle3"]), "sit");
  }

  private want(): "idle" | "heed" | "talk" | "bliss" | "lie" {
    switch (this.mood) { case "listening": case "alert": return "heed"; case "talking": return "talk"; case "happy": return "bliss"; case "sleepy": return "lie"; default: return "idle"; }
  }
  private between(a: number, b: number) { return Math.floor(a + this.random() * (b - a + 1)); }
  private other(names: string[]) {
    const known = names.filter((n) => this.clips[n]), left = known.length > 1 ? known.filter((n) => n !== this.last) : known;
    return left[Math.floor(this.random() * left.length)] ?? Object.keys(this.clips)[0];
  }
  private stay(clip: string, pose: Pose) {
    // Not filmed yet: sit there and breathe.
    if (!this.clips[clip]) { clip = this.other(["idle1", "idle2", "idle3"]); pose = "sit"; }
    const at = { ...this.spot };
    this.last = clip;
    this.plan.push({ step: { clip, frames: this.clips[clip].frames, place: () => at }, pose, spot: at });
  }

  // WHERE
  private onLedge(p: Spot) { const l = this.room.ledge; return !!l && Math.abs(p.y - l.y) < 3 && p.x > l.left - 30 && p.x < l.right + 30; }
  allowed(p: Spot) { const f = this.room.floor; return this.onLedge(p) || (p.y >= BACK - 3 && p.x >= f.left - 40 && p.x <= f.right + 40); }
  private pick(kind: "floor" | "ledge"): Spot | null {
    const l = this.room.ledge, f = this.room.floor;
    // The far end from where he is, so it is worth the walk.
    const across = (a: number, b: number) => (this.spot.x > (a + b) / 2 ? this.between(a, a + Math.min(60, b - a)) : this.between(Math.max(a, b - 60), b));
    if (kind === "ledge") return l ? { x: across(l.left, l.right), y: l.y, s: l.s } : null;
    const x = across(f.left, f.right), y = this.between(BACK, FRONT);
    return { x, y, s: sizeAt(y) };
  }

  // HOW HE GETS THERE
  travel(to: Spot): boolean {
    const from = this.spot, dir = to.x < from.x ? "L" : "R", clips = this.clips, level = (from.y >= BACK - 3 && to.y >= BACK - 3) || (this.onLedge(from) && this.onLedge(to));
    const hop = clips[`hop${dir}`], go = clips[`go${dir}`], walk = clips[`walk${dir}`], stop = clips[`stop${dir}`];
    if (level && go && walk && stop) {
      const size = (from.s + to.s) / 2 * this.unit, ends = far(go) + far(stop), wide = Math.abs(to.x - from.x) / size, loops = Math.max(0, Math.round((wide - ends) / far(walk))), all = ends + loops * far(walk), stretch = wide / all;
      if (stretch < 0.72) return false;
      this.trip = { heading: dir, stretch };
      let done = 0;
      const add = (clip: string, pose: Pose) => { this.go(clip, pose, from, to, done / all, all); done += far(clips[clip]); };
      add(`go${dir}`, "walk");
      for (let i = 0; i < loops; i++) add(`walk${dir}`, "walk");
      add(`stop${dir}`, "sit");
      return true;
    }
    if (!hop?.air) return false;
    const [off, land] = hop.air, high = 46 + Math.max(0, from.y - to.y) * 0.16 + Math.abs(to.x - from.x) * 0.1;
    this.plan.push({ step: { clip: `hop${dir}`, frames: hop.frames, place(f) { const u = Math.max(0, Math.min(1, (f - off) / (land - off))), p = mix(from, to, u); p.y -= high * 4 * u * (1 - u); return p; } }, pose: "sit", spot: to });
    return true;
  }
  /** One part of a walk from a to b; `at` is how far along it starts and `all` how long the whole way is. */
  private go(clip: string, pose: Pose, a: Spot, b: Spot, at: number, all: number) {
    const c = this.clips[clip], path = c.path ?? [0], end = Math.min(1, at + far(c) / all);
    this.plan.push({ step: { clip, frames: c.frames, place: (f) => mix(a, b, Math.min(1, at + Math.abs(path[Math.min(path.length - 1, Math.max(0, Math.floor(f)))]) / all)) }, pose, spot: mix(a, b, end) });
  }
}
