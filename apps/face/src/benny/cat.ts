/** Benny on the page. Every picture is made at the moment it is shown: where he is, which pose, what his face does, and then his drawing is bent to fit. */
import type { Mood } from "../../../../packages/protocol/src/index";
import { Actor, toneOf } from "./actor";
import type { GoldInfo } from "./gold";
import type { Benny, BennyOptions, Voice } from "./index";
import { PACE } from "./keys";
import { Pack, Painter } from "./paint";
import { Puppet } from "./puppet";
import { Roamer, type Room, sizeAt, type Spot } from "./roam";
import { Reader } from "./reader";
import { clamp, mix, Spring } from "./spring";
import { imagine } from "./voice";

/** Size 1 on the stage is this many pixels for each pixel of the golden drawing. */
const UNIT = 0.81, START: Spot = { x: 872, y: 772, s: sizeAt(772) }, DOOR: Spot = { x: 1480, y: 772, s: sizeAt(772) }, BED: Spot = { x: 850, y: 772, s: sizeAt(772) };
const NIGHT = [0.5, 0.52, 0.62] as const;

/** Benny without a page around him: `step` lives a moment, `draw` paints it. Films and tests use this too. */
export class Cat {
  readonly actor: Actor; readonly roam: Roamer; readonly puppet: Puppet;
  night = 0;
  private time = 0; private mood: Mood = "idle"; private close = new Spring(0, 0.55, 1); private at: Spot; private level = 0; private asleep = 0;

  constructor(readonly paint: Painter, pack: Pack<GoldInfo>, start: Spot = START, random: () => number = Math.random) {
    this.actor = new Actor(random); this.roam = new Roamer((PACE * pack.info.keys.walk.size) * UNIT, start, random); this.puppet = new Puppet(paint, pack, this.actor.pose); this.at = start;
    // Every landing is felt: down, and a little back up.
    this.roam.stance.onStart = (from, to) => { this.actor.brace(to === "wake" || from === "curl" || to === "curl" ? 0.25 : 0.8); };
    this.roam.stance.onArrive = (_, last) => { if (last) this.actor.land(0.9); };
  }
  setMood(m: Mood) { this.mood = m; }
  say(v: Voice) {
    let track = v.track ?? imagine(v.text, v.samples ? v.samples.length / v.rate : undefined);
    // A trill or a chirp stays behind closed lips.
    if (v.cat && v.cat !== "meow") track = { ...track, open: track.open.map((x) => x * 0.3) };
    this.actor.say({ track, tone: v.cat ? "meow" : toneOf(v.text), at: v.heard, last: v.last });
  }
  hear(level: number) { this.level = level; }

  step(dt: number) {
    const { actor, roam, puppet } = this, { stance } = roam, talk = this.mood !== "idle" && this.mood !== "sleepy"; this.time += dt;
    roam.mood = this.mood; roam.music = Boolean(actor.music); roam.update(dt, !actor.busy);
    // Asleep his eyes are shut, and they open when his head is up.
    const b = stance.between, down = (s: string) => (s === "curl" ? 1 : 0), sunk = mix(down(b.from), down(b.to), b.u); this.asleep = sunk > 0.45 ? 1 : 0;
    actor.mood = this.mood; actor.asleep = this.asleep; actor.hands = stance.is("sit") && !roam.moving; actor.heard += (clamp(this.level) - actor.heard) * Math.min(1, dt * 14);
    actor.interest = roam.heading && !talk ? { yaw: 20 * roam.heading, pitch: 2 } : null;
    if (this.mood !== "sleepy" && !roam.moving) actor.idleEars();
    actor.update(dt); actor.pose.squash += roam.squash;
    // While you talk with each other he comes a little closer.
    this.close.goal = talk && !roam.moving ? 1 : 0; this.close.step(dt);
    const c = this.close.x, p = roam.spot; this.at = { x: p.x, y: p.y + 12 * c, s: p.s * (1 + 0.11 * c) };
    Object.assign(puppet, { phase: roam.phase, go: b.from.startsWith("walk") || b.to.startsWith("walk") ? 1 : 0, stretch: roam.stretch, lift: roam.lift });
    puppet.update(b, { x: this.at.x, y: this.at.y - roam.lift, k: this.at.s * UNIT }, dt, this.time);
  }
  draw() { const n = this.night; this.paint.light = [mix(1, NIGHT[0], n), mix(1, NIGHT[1], n), mix(1, NIGHT[2], n)]; this.puppet.draw(); }
  /** Is he at this point of the stage? */
  covers(x: number, y: number) {
    const k = this.at.s * UNIT, h = this.puppet.headAt(), tall = -h.y + 190, dx = (x - this.at.x - h.x * 0.45 * k) / (205 * k), dy = (y - this.at.y + (tall / 2) * k) / ((tall / 2) * 1.04 * k);
    return dx * dx + dy * dy < 1;
  }
  /** Where on his head a finger is, -1 to 1. */
  onHead(x: number, y: number) { const k = this.at.s * UNIT, h = this.puppet.headAt(); return { x: clamp((x - this.at.x - h.x * k) / (150 * k), -1, 1), y: clamp((y - this.at.y - h.y * k) / (150 * k), -1, 1) }; }
}

export async function openCat(canvas: HTMLCanvasElement, { still = false, beforeFrame }: BennyOptions): Promise<Benny> {
  const pack = await Pack.load<GoldInfo>("./benny/"); const reader = new Reader(); let mood: Mood = "idle", fps = 0, cat: Cat | null = null, paint: Painter | null = null;
  if (pack) try { paint = new Painter(canvas); } catch { /* no WebGL: the screen works without him */ }
  const query = new URLSearchParams(location.search), asleep = query.has("asleep"), here = still || asleep || query.has("here");
  if (pack && paint) { cat = new Cat(paint, pack, here ? START : DOOR); pack.forget(); if (asleep) cat.roam.sleep(BED); } else canvas.hidden = true;
  // The whole screen is his: he is painted where he is, at the size of the screen.
  const fit = () => { const k = Math.min(devicePixelRatio || 1, 1920 / (innerWidth || 1280)), w = Math.round((innerWidth || 1280) * k), h = Math.round((innerHeight || 800) * k); if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; } };
  Object.assign(canvas.style, { width: "100%", height: "100%" }); fit(); addEventListener("resize", fit);
  const show = () => { if (cat) { paint!.begin(); cat.draw(); } };
  // He comes in from the right, so the first thing he does is walk to you.
  if (cat && !here) cat.roam.travel(START);
  if (still) { cat?.step(1 / 60); show(); }
  else {
    let last = 0;
    const frame = (t: number) => { const dt = Math.min(0.05, Math.max(0.001, (t - last) / 1000)); last = t; fps += (1 / dt - fps) * 0.05; beforeFrame?.(dt); cat?.step(dt); show(); requestAnimationFrame(frame); };
    requestAnimationFrame(frame);
  }
  const point = (x: number, y: number) => { const k = 1280 / (innerWidth || 1280); return [x * k, y * k] as const; };
  return {
    get mood() { return mood; }, get fps() { return fps; },
    setMood(next) { mood = next; cat?.setMood(next); },
    setPurring(on) { if (cat) cat.actor.purring = on; },
    // Nobody tells him the beat, so he takes a comfortable one.
    setMusic(on) { if (cat) cat.actor.music = on ? 104 : 0; },
    setNight(k) { if (cat) { cat.night = k; if (still) show(); } },
    setRoom(next: Room) { if (cat) cat.roam.room = next; },
    prepare: (samples, rate) => reader.read(samples, rate),
    say(voice) { cat?.say(voice); }, hush() { cat?.actor.hush(); }, hear(level) { cat?.hear(level); },
    at(x, y) { return cat?.covers(...point(x, y)) ?? false; },
    stroke(at) { if (cat) cat.actor.touch = at ? cat.onHead(...point(at.x, at.y)) : null; },
    stir() { cat?.actor.notice(); },
  };
}
