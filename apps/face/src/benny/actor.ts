/**
 * His acting while he sits. Nothing is played back: every answer is a new performance, made from the sound of his voice, the words and his mood.
 *
 * The order of things is what makes it look alive, and it is always the same: eyes first, then the head, then the body, and fur, ears and tail after that.
 * Before a big movement he goes a little the other way, and he arrives a little too far and comes back.
 */
import type { Mood } from "../../../../packages/protocol/src/index";
import { type Pose, rest } from "./pose";
import { clamp, drift, mix, smooth, Spring } from "./spring";
import { at, type Track } from "./voice";

/** What kind of sentence it is; read from the words, see `toneOf`. */
export type Tone = "plain" | "hello" | "yes" | "no" | "sorry" | "ask" | "cheer" | "night" | "hum" | "love" | "meow";
export interface Line { track: Track; tone: Tone; /** Seconds since the first sound. */ at(): number; last: boolean }

export function toneOf(text: string): Tone {
  const t = text.toLowerCase().trim();
  if (!t) return "plain";
  if (/^(hi|hello|hey|good morning|morning|welcome|there you are|finally)\b/.test(t)) return "hello";
  if (/\b(good ?night|sleep well|sweet dreams)\b|^night\b/.test(t)) return "night";
  if (/\b(sorry|couldn't|can't|cannot|couldn’t|can’t|didn't go|failed|unable|not reach|went wrong|offline|isn't answering|not answering)\b/.test(t)) return "sorry";
  if (/^(hm+|let me|one moment|give me|well,|thinking)\b/.test(t)) return "hum";
  if (/\?\s*$/.test(t)) return "ask";
  if (/\b(love you|come closer|missed you)\b/.test(t)) return "love";
  if (/^(no|nope|not)\b/.test(t)) return "no";
  if (/!\s*$|\b(great|awesome|yay|congrat|perfect|critter crunch)\b/.test(t)) return "cheer";
  if (/^(yes|yeah|yep|sure|okay|ok|done|of course|any ?time|got it|you're welcome|playing|on it|all set)\b/.test(t)) return "yes";
  return "plain";
}

/** How quickly each part follows (times a second) and how much it overshoots (1: not at all). */
const FEEL = {
  yaw: [1.55, 0.78], pitch: [1.9, 0.72], roll: [1.25, 0.7], hx: [1.3, 0.75], hy: [2.1, 0.55], near: [0.85, 0.85], joy: [4.2, 0.95], squint: [3, 0.9], pupil: [1.7, 0.85], shine: [2.5, 0.5], big: [3.6, 0.6],
  browL: [4.2, 0.7], browR: [3.7, 0.7], worry: [2.4, 0.9], nose: [6, 0.8], puff: [5, 0.7], smile: [2.3, 0.85], earL: [3.9, 0.42], earR: [4.4, 0.42], flatL: [2.7, 0.6], flatR: [2.5, 0.6],
  rise: [2.4, 0.5], squash: [3.3, 0.4], shift: [0.8, 0.8], body: [1.0, 0.65], lean: [0.75, 0.8], arm: [1.55, 0.72], armTurn: [2.2, 0.55], wrist: [3, 0.45], left: [1.5, 0.72], leftTurn: [2.1, 0.55], leftWrist: [2.8, 0.45],
} as const;
type Part = keyof typeof FEEL;
const PARTS = Object.keys(FEEL) as Part[];

interface Move { t: number; long: number; run(u: number, add: (part: Part, v: number) => void): void }
const between = (r: () => number, a: number, b: number) => a + (b - a) * r();
const hump = (x: number, mid: number, wide: number) => Math.exp(-((x - mid) ** 2) / (2 * wide * wide));

export class Actor {
  readonly pose: Pose = rest();
  mood: Mood = "idle";
  /** How loud the person is speaking, 0 to 1. */
  heard = 0;
  /** Where something interesting is, as degrees right and up from straight ahead. Null: the person in front of him. */
  interest: { yaw: number; pitch: number } | null = null;
  /** The finger that strokes him, from the middle of his head, -1 to 1. */
  touch: { x: number; y: number } | null = null;
  purring = false;
  /** 1 while he sleeps. */
  asleep = 0;
  /** His paws are free to talk with: he sits. */
  hands = true;
  music = 0;
  private s = Object.fromEntries(PARTS.map((k) => [k, new Spring(k === "pupil" ? 1 : 0, FEEL[k][0], FEEL[k][1])])) as Record<Part, Spring>;
  private eyeX = new Spring(0, 8, 0.9); private eyeY = new Spring(0, 8, 0.9); private tail = new Spring(0, 0.62, 0.55); private tip = new Spring(0, 0.85, 0.3);
  private t = 0; private moves: Move[] = []; private line: Line | null = null; private wave = 0;
  // Slow choices, each with the time of the next one.
  private look = { yaw: 0, pitch: 0, until: 0, away: false }; private lids: { t: number; slow: number }[] = []; private nextBlink = 1.5; private nextEar = 3; private nextTail = 1; private nextIdle = 9; private tailGoal = 0; private jitter = { x: 0, y: 0, until: 0 };
  private stance = { yaw: 0, roll: 0, shift: 0, lean: 0, body: 0, hx: 0 }; private stanceAt = 0; private sideNow = 1; private beatAt = -1; private styles: number[] = []; private said = 0; private explain: 0 | 1 | 2 | 3 = 0; private settleAt = -9; private lastMood: Mood = "idle"; private moodAt = 0; private breath = 0; private inhale = 0; private quietFor = 0; private loudFor = 0; private lidNow = 0; private tiltAt = 0; private tilt = 1; private finished: Tone = "plain";

  constructor(private random: () => number = Math.random) {}

  /** He starts a sentence. */
  say(line: Line) {
    this.line = line; this.beatAt = -1; this.said++; this.settleAt = -9;
    this.styles = line.track.beats.map(() => this.random());
    const first = this.t - Math.min(0.2, this.t); void first;
    const long = line.track.seconds, r = this.random;
    // Sometimes he talks with his paws: with one of them, or with both when he does not know or asks.
    this.explain = this.hands && line.tone !== "hello" && line.tone !== "cheer" && line.tone !== "night" && line.tone !== "meow" && long > 1.9 && (this.said % 2 === 0 || r() < 0.35) ? (line.tone === "ask" || line.tone === "sorry" ? (r() < 0.6 ? 3 : 2) : r() < 0.42 ? 1 : 2) : 0;
    this.newStance(true);
    switch (line.tone) {
      case "hello": this.hop(0.6); if (this.hands) this.waveHello(Math.min(2.6, Math.max(1.8, long))); break;
      case "yes": this.nod(1, 0.05); this.nod(0.6, 0.42); break;
      case "no": this.shake(0.08); break;
      case "cheer": this.hop(0.8, 0.05); if (this.hands) this.paws(Math.min(2.2, Math.max(1.3, long * 0.8))); break;
      case "meow": this.play(long + 0.2, (u, add) => { const k = smooth(0, 0.18, u) * smooth(long + 0.2, long * 0.6, u); add("pitch", 9 * k); add("squint", 0.6 * k); add("rise", 0.5 * k); add("worry", 0.35 * k); }); break;
    }
    if (line.tone !== "hello" && r() < 0.6) this.blink(0.05);
  }
  /** Cut short, or the reply is over. */
  hush() { if (this.line) { this.finished = this.line.tone; this.settleAt = this.t; } this.line = null; }
  get talking() { return this.line !== null; }

  /** Is he in the middle of something with his paws? Then he does not go anywhere. */
  get busy() { return this.pose.arm > 0.03 || this.pose.left > 0.03 || this.t < this.washTo || this.t - this.yawnAt < 2.9; }
  /** Somebody is there: he looks. */
  notice() { this.look.until = 0; this.look.away = true; if (this.random() < 0.5) this.blink(0.05); }
  /** Before he moves as a whole: a little down. After it: he lands, and his fur with him. */
  brace(k: number) { this.play(0.3, (u, add) => add("squash", 0.055 * k * hump(u, 0.09, 0.05))); }
  land(k: number) { this.play(0.5, (u, add) => { add("squash", k * (0.06 * hump(u, 0.04, 0.05) - 0.025 * hump(u, 0.2, 0.06))); add("pitch", -4 * k * hump(u, 0.08, 0.07)); }); this.tail.kick(this.random() < 0.5 ? 3 : -3); }

  /** He heard his name. Within a quarter of a second he is all there. */
  perk() {
    this.blink(0, 0.8);
    this.play(0.95, (u, add) => {
      // Down first, then up.
      add("squash", 0.05 * hump(u, 0.07, 0.05) - 0.035 * hump(u, 0.24, 0.07)); add("rise", 1.1 * smooth(0.06, 0.2, u) * smooth(0.95, 0.4, u)); add("big", 0.75 * smooth(0.04, 0.16, u) * smooth(0.9, 0.35, u));
      const k = smooth(0, 0.1, u) * smooth(0.95, 0.5, u); add("earL", -0.75 * k); add("earR", -0.75 * k); add("browL", 0.9 * k); add("browR", 0.9 * k); add("pupil", 0.35 * k); add("pitch", 3 * k);
    });
    this.tail.kick(5); this.look.until = 0; this.look.away = false;
  }

  // SMALL PIECES OF ACTING
  private play(long: number, run: Move["run"], wait = 0) { this.moves.push({ t: this.t + wait, long, run }); }
  blink(wait = 0, slow = 1) { const t = this.t + wait; if (!this.lids.some((l) => Math.abs(l.t - t) < 0.34)) this.lids.push({ t, slow }); this.nextBlink = t + between(this.random, 2.2, 5.5); }
  /** Cats close their eyes slowly at people they love. */
  slowBlink(wait = 0) { this.lids.push({ t: this.t + wait, slow: 5.2 }); this.nextBlink = this.t + wait + between(this.random, 3.5, 6); }
  private nod(k = 1, wait = 0) { this.play(0.5, (u, add) => { add("pitch", k * (3.2 * hump(u, 0.08, 0.06) - 9.5 * hump(u, 0.24, 0.085))); add("hy", k * 4 * hump(u, 0.25, 0.08)); }, wait); }
  private shake(wait = 0) { this.play(1.05, (u, add) => add("yaw", 13 * Math.sin(u * 2 * Math.PI * 2.1) * smooth(0, 0.15, u) * smooth(1.05, 0.5, u)), wait); }
  private hop(k = 1, wait = 0) { this.play(0.8, (u, add) => { add("squash", k * (0.075 * hump(u, 0.09, 0.055) - 0.05 * hump(u, 0.25, 0.06) + 0.03 * hump(u, 0.42, 0.06))); add("rise", k * 1.2 * hump(u, 0.26, 0.08)); }, wait); }
  /** Both paws up in the air. */
  private paws(long: number) { this.setWave(1); this.play(long, (u, add) => { const k = smooth(0.02, 0.1, u) * smooth(long, long - 0.15, u), w = smooth(0.35, 0.5, u) * smooth(long - 0.1, long - 0.4, u), c = Math.sin((u - 0.35) * 2 * Math.PI * 2.6); add("arm", k); add("left", k); add("armTurn", this.aside(12) * k + 7 * w * c); add("leftTurn", 7 * w * c); add("wrist", 10 * w * c); add("leftWrist", 10 * w * c); add("pitch", 3 * k); add("smile", 0.3 * k); }, 0.02); }
  /** Which drawing his right arm is; only changed while it is down. */
  private setWave(k: 0 | 1) { if (this.s.arm.x < 0.06) this.wave = k; }
  /** If his paw was still at his chin from thinking, he holds it further out, so that it is not in front of his mouth while he talks. */
  private aside(degrees: number) { return this.wave ? 0 : degrees; }
  private flick(side: "earL" | "earR", k = 1, wait = 0) { this.play(0.3, (u, add) => add(side, k * 1.5 * Math.sin((u / 0.3) * Math.PI * 3) * smooth(0.3, 0.05, u)), wait); }
  private waveHello(long: number) { this.setWave(1); this.play(long, (u, add) => { const k = smooth(0.05, 0.12, u) * smooth(long, long - 0.12, u), w = smooth(0.42, 0.6, u) * smooth(long - 0.15, long - 0.5, u); add("arm", k); add("armTurn", this.aside(16) * k + w * 9 * Math.sin((u - 0.42) * 2 * Math.PI * 2.15)); add("wrist", w * 17 * Math.sin((u - 0.5) * 2 * Math.PI * 2.15)); add("roll", 3 * k); add("shift", -0.35 * k); }, 0.02); }
  private sniff() { this.play(0.9, (u, add) => { const k = smooth(0, 0.1, u) * smooth(0.9, 0.6, u); add("nose", k * (0.5 + 0.8 * Math.sin(u * 2 * Math.PI * 4.6))); add("puff", 0.6 * k); add("pitch", 4 * k); }); }
  private yawn() {
    this.play(2.9, (u, add) => { const k = smooth(0.1, 1, u) * smooth(2.75, 1.95, u); add("pitch", 11 * k); add("joy", 0.25 * k); add("flatL", 0.55 * k); add("flatR", 0.55 * k); add("rise", 0.6 * k); add("near", -0.3 * k); });
    this.yawnAt = this.t; this.blink(2.95, 1.4);
  }
  private yawnAt = -99;
  /** He washes his face with one paw. */
  private wash() {
    const n = 5 + Math.floor(this.random() * 3), long = 0.9 + n * 0.46; this.setWave(0);
    this.play(long, (u, add) => {
      const k = smooth(0.05, 0.25, u) * smooth(long, long - 0.3, u), w = smooth(0.6, 0.8, u) * smooth(long - 0.25, long - 0.5, u), c = Math.sin((u - 0.6) * 2 * Math.PI * 2.17);
      add("arm", k); add("armTurn", w * (5 + 10 * c)); add("wrist", w * 16 * Math.sin((u - 0.68) * 2 * Math.PI * 2.17)); add("roll", k * (5 + 4 * w * c)); add("pitch", -k * (4 + 3 * w * c)); add("yaw", k * 5); add("joy", 0.0); add("squint", 0.5 * k);
    });
    this.washFrom = this.t; this.washTo = this.t + long;
  }
  private washFrom = -99; private washTo = -99;

  /** A new way of sitting there, the other way round from the last. */
  private newStance(start = false) {
    const r = this.random; this.sideNow = -this.sideNow; const s = this.sideNow, k = start ? 1 : between(r, 0.6, 1.15);
    this.stance = { yaw: s * between(r, 2.5, 8) * k, roll: -s * between(r, 0.5, 5) * k, shift: s * between(r, 0.15, 0.6), lean: s * between(r, 0.05, 0.42), body: s * between(r, 0.2, 0.9), hx: s * between(r, 0, 5) };
    this.stanceAt = this.t;
  }

  update(dt: number) {
    this.t += dt;
    const { t, s, random: r, mood } = this, goal: Record<Part, number> = Object.fromEntries(PARTS.map((k) => [k, k === "pupil" ? 1 : 0])) as Record<Part, number>, add = (k: Part, v: number) => { goal[k] += v; };
    if (mood !== this.lastMood) { this.changed(this.lastMood, mood); this.lastMood = mood; this.moodAt = t; }
    const since = t - this.moodAt; let sleepy = 0, open = 0, wide = 0, blinkEvery = 1, tailPace = 1, breathPace = 3.7, deep = 1;

    // WHERE HE LOOKS
    if (t > this.look.until) this.chooseLook();
    let look = this.interest && mood !== "talking" ? this.interest : this.look;

    // HIS MOOD
    switch (mood) {
      case "listening": case "alert": {
        const a = mood === "alert" ? 0.5 : 0;
        if (t > this.tiltAt) { this.tilt = -this.tilt * between(r, 0.75, 1.2); this.tiltAt = t + between(r, 2.2, 4.2); if (since > 1) { this.blink(0.02); this.flick(this.tilt > 0 ? "earR" : "earL", 0.5, 0.25); } }
        add("near", 0.95); add("roll", 6.5 * clamp(this.tilt, -1.2, 1.2) * smooth(0.25, 0.9, since)); add("lean", 0.28 * this.tilt); add("shift", 0.3 * this.tilt); add("yaw", -2.5 * this.tilt); add("pupil", 0.42 + a * 0.2); add("browL", 0.35 + a + (this.tilt > 0 ? 0.3 : 0)); add("browR", 0.35 + a + (this.tilt < 0 ? 0.3 : 0)); add("smile", 0.22); add("rise", 0.35 + a);
        // His ears turn to every sound that comes in.
        const e = this.heard; add("earL", -0.42 - 0.35 * e + 0.12 * drift(t * 3, 1)); add("earR", -0.42 - 0.35 * e + 0.12 * drift(t * 3, 4)); add("big", 0.12 + 0.1 * e + a * 0.4);
        this.follow(dt); breathPace = 4.4; deep = 0.6; tailPace = 0.7; blinkEvery = 1.3;
        look = { yaw: 0, pitch: 0 };
        break;
      }
      case "thinking": {
        const k = smooth(0.1, 0.6, since), side = Math.floor(since / 2.6) % 2 ? -1 : 1; look = { yaw: 13 * side, pitch: 11 };
        add("yaw", 6 * side * k); add("pitch", 5 * k); add("roll", -5 * side * k); add("squint", 0.3 * k); add("browL", (side < 0 ? 0.9 : 0.1) * k); add("browR", (side > 0 ? 0.9 : 0.1) * k); add("puff", 0.35 * k); add("smile", 0.15); add("earL", side < 0 ? -0.5 : 0.35); add("earR", side > 0 ? -0.5 : 0.35); add("lean", -0.12 * side);
        if (since > 0.75) { this.setWave(0); add("arm", 1); add("armTurn", 2.5 * Math.sin(t * 2.4)); add("wrist", 5 * Math.max(0, Math.sin(t * 2 * Math.PI * 1.15)) ** 3); }
        tailPace = 2.2; blinkEvery = 0.8;
        break;
      }
      case "happy": {
        const k = smooth(0, 0.35, since); add("joy", k); add("smile", 0.85 * k); add("near", 0.45); add("pitch", 3 * k + 2.4 * Math.sin(t * 2.1)); add("roll", 7 * Math.sin(t * 1.25) * k); add("lean", 0.3 * Math.sin(t * 1.25 - 0.5)); add("browL", 0.45); add("browR", 0.45); add("flatL", 0.22); add("flatR", 0.22); add("body", 0.7 * Math.sin(t * 1.25 - 0.9));
        if (this.touch) { add("roll", 10 * this.touch.x); add("hx", 12 * this.touch.x); add("pitch", 5 * -this.touch.y); }
        breathPace = 3; tailPace = 1.5; break;
      }
      case "sleepy": { const k = smooth(0, 5, since); sleepy = k * (0.72 + 0.28 * smooth(0.2, 0.6, drift(t * 0.8, 3))); add("pitch", -8 * k - 5 * k * Math.max(0, drift(t * 0.6, 8))); add("flatL", 0.25 * k); add("flatR", 0.25 * k); add("rise", -0.6 * k); add("roll", 3 * k); breathPace = 5; deep = 1.3; tailPace = 0.35; blinkEvery = 3; break; }
      default: {
        add("smile", 0.1); add("roll", 2.6 * drift(t * 0.42, 2)); add("shift", 0.5 * drift(t * 0.23, 5)); add("body", 0.6 * drift(t * 0.2, 9)); add("lean", 0.14 * drift(t * 0.17, 6)); add("earL", 0.14 * drift(t * 0.9, 3)); add("earR", 0.14 * drift(t * 0.8, 7));
        if (this.music) { const b = Math.sin(t * Math.PI * 2 * this.music / 60 / 2); add("roll", 4.5 * b); add("shift", 0.5 * b); add("hy", 3 * Math.abs(b)); add("smile", 0.3); add("squint", 0.25); tailPace = 1.6; }
        if (t > this.nextIdle && !this.line) { this.nextIdle = t + between(r, 9, 20); const d = r(); if (d < 0.24) this.sniff(); else if (d < 0.44) this.slowBlink(); else if (d < 0.62) { if (this.hands) this.wash(); else this.slowBlink(); } else if (d < 0.74) this.yawn(); else if (d < 0.88) this.newStance(); else if (this.hands) this.hop(0.4); }
      }
    }

    // HE SPEAKS
    const line = this.line;
    if (line) {
      const v = line.track, u = line.at(), lead = u + 0.045, gain = line.tone === "night" ? 0.6 : line.tone === "sorry" ? 0.72 : line.tone === "cheer" || line.tone === "hello" ? 1.02 : line.tone === "meow" ? 1.25 : 0.88;
      const o = at(v.open, lead), tune = at(v.tune, u + 0.08), loud = at(v.loud, u + 0.05); open = o ** 0.74 * gain; wide = at(v.wide, lead + 0.01) * 0.85 + (line.tone === "sorry" ? -0.1 : 0.22);
      // Take a breath in every pause, let it out while speaking.
      const pause = v.pauses.find((p) => u > p.from - 0.08 && u < p.to); this.inhale = pause || u < 0.05 ? 1 : Math.max(0, this.inhale - dt * 0.55);
      // Turn with the first strong word of each phrase.
      while (this.beatAt + 1 < v.beats.length && v.beats[this.beatAt + 1].t < u + 0.14) {
        const b = v.beats[++this.beatAt], fresh = v.pauses.some((p) => b.t - p.to > -0.05 && b.t - p.to < 0.5);
        if ((fresh || t - this.stanceAt > 1.5) && b.power > 0.42) { this.newStance(); if (r() < 0.5) this.blink(0.02); }
        if (b.power > 0.75 && r() < 0.35) this.flick(r() < 0.5 ? "earL" : "earR", 0.45, 0.05);
      }
      const st = this.stance; add("yaw", st.yaw); add("roll", st.roll); add("shift", st.shift); add("lean", st.lean); add("body", st.body); add("hx", st.hx); add("near", 0.5);
      // His head carries the melody, and dips on every stressed word: up just before it, down on it.
      add("pitch", 4.2 * tune + 1.5); add("browL", 0.18 + 0.75 * Math.max(0, tune)); add("browR", 0.18 + 0.75 * Math.max(0, tune)); add("hy", -2.5 * tune);
      v.beats.forEach((b, i) => {
        const d = u - b.t; if (d < -0.45 || d > 0.6 || b.power < 0.3) return;
        const k = b.power, up = hump(d, -0.15, 0.07), down = hump(d, 0.03, 0.085), way = this.styles[i] ?? 0;
        if (way < 0.6) { add("pitch", k * (3.5 * up - 9 * down)); add("hy", k * (5.5 * down - 2 * up)); } else if (way < 0.82) { const e = i % 2 ? 1 : -1; add("roll", e * k * (6 * down - 2 * up)); add("yaw", e * 3 * k * down); add("pitch", -3 * k * down); } else { add("near", 0.9 * k * down); add("pitch", 3 * k * up); add("hy", -3 * k * up); }
        if (k > 0.6) { add("browL", 0.75 * k * hump(d, -0.02, 0.13)); add("browR", 0.75 * k * hump(d, -0.02, 0.13)); add("big", 0.22 * k * hump(d, 0, 0.12)); }
        add("rise", 0.55 * k * down); add("squash", k * (0.012 * up - 0.014 * down)); add("body", 0.35 * k * down * (i % 2 ? 1 : -1));
        if (this.explain === 1) { add("armTurn", 17 * k * down - 8 * k * up); add("wrist", 14 * k * hump(d, 0.09, 0.09) - 6 * k * up); }
        if (this.explain >= 2) { add("leftTurn", -(12 * k * down - 7 * k * up)); add("leftWrist", -(15 * k * hump(d, 0.09, 0.09) - 8 * k * up)); }
        if (this.explain === 3) { add("armTurn", 12 * k * down - 7 * k * up); add("wrist", 15 * k * hump(d, 0.09, 0.09) - 8 * k * up); }
      });
      if (this.explain) {
        const on = smooth(0.12, 0.2, u) * smooth(v.seconds - 0.15, v.seconds - 0.45, u), drift = 4 * on * Math.sin(u * 1.9);
        if (this.explain === 1) { this.setWave(0); add("arm", on); add("armTurn", -44 * on + drift); }
        else { add("left", 0.86 * on); add("leftTurn", -4 * on - drift); if (this.explain === 3) { this.setWave(1); add("arm", 0.8 * on); add("armTurn", 6 * on + drift); add("roll", 3 * on * this.sideNow); add("rise", 0.3 * on); } }
      }
      add("squint", 0.22 * smooth(0.45, 0.9, open)); add("smile", 0.3 + 0.25 * loud); add("puff", 0.5 * (1 - smooth(0.02, 0.1, o)) * loud);
      const e = smooth(v.seconds - 0.9, v.seconds - 0.25, u);
      switch (line.tone) {
        case "hello": case "cheer": add("smile", 0.45); add("squint", 0.3 * loud); add("browL", 0.3); add("browR", 0.3); add("pupil", 0.25); tailPace = 2; break;
        case "ask": add("roll", 7.5 * e * this.sideNow); add("browL", 0.75 * e); add("browR", 0.75 * e); add("near", 0.6 * e); add("earL", -0.45 * e); add("earR", -0.45 * e); add("pitch", 3 * e); break;
        case "sorry": add("worry", 0.95); add("flatL", 0.5); add("flatR", 0.5); add("pitch", -5.5); add("smile", -0.65); add("rise", -0.5); tailPace = 0.5; break;
        case "night": sleepy = 0.36; add("smile", 0.25); add("pitch", -2.5); add("roll", 4); tailPace = 0.5; breathPace = 4.6; break;
        case "love": add("smile", 0.5); add("roll", 5); add("squint", 0.35); add("near", 0.5); add("pupil", 0.3); break;
        case "hum": look = { yaw: 12 * this.sideNow, pitch: 9 }; add("pitch", 3); add("browL", this.sideNow < 0 ? 0.7 : 0); add("browR", this.sideNow > 0 ? 0.7 : 0); break;
        case "yes": add("smile", 0.25); break;
      }
      breathPace = 0; blinkEvery = 0.75; if (u > v.seconds + 0.6) this.hush();
    } else if (this.settleAt > 0) {
      // The moment after the last word says as much as the words.
      const u = t - this.settleAt, k = smooth(2.6, 1.3, u);
      if (u < dt * 1.5) { if (this.finished === "ask") this.flick("earR", 0.6, 0.35); else if (this.finished !== "sorry") this.slowBlink(0.3); this.newStance(); }
      if (k > 0) switch (this.finished) { case "ask": add("roll", 7.5 * k * this.sideNow); add("browL", 0.65 * k); add("browR", 0.65 * k); add("near", 0.8 * k); add("earL", -0.45 * k); add("earR", -0.45 * k); add("pupil", 0.3 * k); break; case "sorry": add("worry", 0.7 * k); add("flatL", 0.35 * k); add("flatR", 0.35 * k); add("pitch", -4 * k); break; default: add("smile", 0.6 * k); add("near", 0.35 * k); add("roll", 3 * k * this.sideNow); }
      else this.settleAt = -9;
    }

    // MOVES THAT ARE STILL RUNNING
    this.moves = this.moves.filter((m) => { const u = t - m.t; if (u >= m.long) return false; if (u >= 0) m.run(u, add); return true; });
    const yawn = t - this.yawnAt; if (yawn < 2.9 && !line) { const k = smooth(0.35, 1.05, yawn) * smooth(2.5, 1.9, yawn); open = Math.max(open, 1.12 * k); wide = mix(wide, 0.05, k); sleepy = Math.max(sleepy, 0.92 * smooth(0.2, 0.8, yawn) * smooth(2.75, 2.2, yawn)); }
    if (t < this.washTo) sleepy = Math.max(sleepy, smooth(0.35, 0.6, t - this.washFrom) * smooth(0.1, 0.4, this.washTo - t));

    // EYES GO FIRST. The head follows a part of the way, and the eyes stay on what he looks at while the head moves.
    if (t > this.jitter.until) this.jitter = { x: between(r, -0.55, 0.55), y: between(r, -0.35, 0.35), until: t + between(r, 0.35, 1.5) };
    if (mood === "idle" && !line) { add("yaw", look.yaw * 0.72); add("pitch", look.pitch * 0.7); } else if (mood !== "thinking") { add("yaw", look.yaw * 0.35); add("pitch", look.pitch * 0.35); }
    if (!this.hands) { goal.arm = goal.left = 0; }
    if (this.asleep) { sleepy = 1; breathPace = 5.6; deep = 1.5; for (const k of ["yaw", "pitch", "roll", "near", "rise", "hx", "hy", "lean", "shift", "body"] as const) goal[k] = 0; look = { yaw: 0, pitch: 0 }; }
    const vibrate = this.purring ? 0.5 * Math.sin(t * 2 * Math.PI * 23) : 0;
    for (const k of PARTS) { s[k].goal = goal[k]; s[k].step(dt); }
    this.eyeX.goal = clamp((look.yaw - s.yaw.x) * 0.36, -6.4, 6.4) + this.jitter.x; this.eyeY.goal = clamp(-(look.pitch - s.pitch.x) * 0.3, -5, 4.5) + this.jitter.y;
    this.eyeX.step(dt); this.eyeY.step(dt);

    // LIDS
    if (t > this.nextBlink) { this.blink(0); this.nextBlink = t + between(r, 1.8, 5.2) * blinkEvery; if (r() < 0.16) this.lids.push({ t: t + 0.36, slow: 0.9 }); }
    let shut = 0;
    this.lids = this.lids.filter((l) => { const u = (t - l.t) / l.slow; if (u > 0.42) return false; shut = Math.max(shut, u < 0 ? 0 : u < 0.075 ? smooth(0, 0.075, u) : u < 0.115 ? 1 : 1 - smooth(0.115, 0.34, u)); return true; });
    this.lidNow += (sleepy - this.lidNow) * Math.min(1, dt * (this.asleep ? 9 : mood === "idle" || mood === "sleepy" ? 3 : 8));
    const lids = Math.max(shut, this.lidNow), joy = clamp(s.joy.x), all = Math.max(lids, joy * 1.02);

    // BREATH
    if (breathPace) { this.breath += (dt * 2 * Math.PI) / breathPace; this.air += (deep * (0.5 - 0.5 * Math.cos(this.breath)) - this.air) * Math.min(1, dt * 7); } else this.air += (0.25 + 0.95 * this.inhale - this.air) * Math.min(1, dt * (this.inhale > 0.9 ? 9 : 3));

    // TAIL: now and then it decides to go to the other side; the tip follows late.
    if (t > this.nextTail) { this.nextTail = t + between(r, 1.3, 3.6) / tailPace; this.tailGoal = (this.tailGoal > 0 ? -1 : 1) * between(r, 0.35, 1) * mix(0.7, 1.25, clamp(tailPace - 0.4)); }
    this.tail.hertz = 0.62 * Math.sqrt(tailPace); this.tail.goal = this.tailGoal; this.tail.step(dt); this.tip.goal = -this.tail.v * 0.34 + this.tailGoal * 0.25; this.tip.step(dt);

    const p = this.pose; for (const k of PARTS) p[k] = s[k].x;
    p.pupil = clamp(s.pupil.x, 0.55, 1.75); p.gx = this.eyeX.x; p.gy = this.eyeY.x; p.shine = 0.35 * Math.sin(t * 2.2) + s.pitch.v * 0.015;
    p.shutL = clamp(all + 0.02 * (lids > 0.05 && lids < 0.95 ? 1 : 0)); p.shutR = clamp(all); p.joy = joy; p.squint = clamp(s.squint.x);
    p.open = Math.max(0, open + (mood === "happy" && !line ? 0.32 * joy * smooth(0.2, 0.7, Math.sin(t * 0.7)) : 0)); p.wide = clamp(wide + 0.25 * joy, -1, 1);
    p.arm = Math.max(0, s.arm.x); if (p.arm < 0.02 && s.arm.goal === 0) p.arm = 0; p.left = Math.max(0, s.left.x); if (p.left < 0.02 && s.left.goal === 0) p.left = 0; p.wave = this.wave;
    p.breath = this.air + 0.12 * Math.sin(t * 1.1); p.hx += vibrate * 0.7; p.hy += vibrate; p.tail = this.tail.x; p.tip = this.tip.x + 0.18 * drift(t * 1.4, 2);
  }
  private air = 0;

  private changed(from: Mood, to: Mood) {
    this.look.until = 0;
    if (to === "listening") { this.perk(); this.tiltAt = this.t + 1.6; }
    if (to === "alert") this.perk();
    if (to === "thinking") { this.nod(0.45, 0); this.blink(0.05); }
    if (to === "happy") { this.hop(0.6); this.tail.kick(4); }
    if (from === "thinking" && to === "talking") { this.blink(0); this.flick("earL", 0.5); }
    if (from === "listening" && to === "idle") this.blink(0.1);
  }
  /** While you speak he follows you: a small nod when you pause. */
  private follow(dt: number) {
    if (this.heard > 0.14) { this.loudFor += dt; this.quietFor = 0; } else { this.quietFor += dt; if (this.quietFor > 0.34 && this.loudFor > 0.55) { this.nod(0.5); this.loudFor = 0; } }
  }
  private chooseLook() {
    const r = this.random, t = this.t, home = this.mood !== "idle" || this.line !== null;
    if (home) { this.look = { yaw: 0, pitch: 0, until: t + 2, away: false }; if (this.line && r() < 0.28 && this.line.at() > 0.2) this.look = { yaw: between(r, 5, 11) * (r() < 0.5 ? -1 : 1), pitch: between(r, -2, 7), until: t + between(r, 0.35, 0.7), away: true }; return; }
    // Mostly he watches you. Sometimes something in the room is more interesting.
    const away = !this.look.away && r() < 0.55, yaw = away ? between(r, 8, 21) * (r() < 0.5 ? -1 : 1) : between(r, -1.5, 1.5), pitch = away ? between(r, -7, 9) : 0;
    if (Math.abs(yaw - this.look.yaw) > 9) { if (r() < 0.7) this.blink(0.03); this.flick(yaw > 0 ? "earR" : "earL", 0.35, 0.05); }
    this.look = { yaw, pitch, away, until: t + (away ? between(r, 1, 2.8) : between(r, 2.4, 5.5)) };
  }
  /** Ear flicks of a cat that sits still. */
  idleEars() { if (this.t > this.nextEar) { this.nextEar = this.t + between(this.random, 2.5, 8); this.flick(this.random() < 0.5 ? "earL" : "earR", between(this.random, 0.5, 1)); } }
}
