/** Only for making him. `shoot({ yaw: 12 })` draws one settled pose; `scene([...])` and `step()` play a scene picture by picture, for films. */
import type { Mood } from "../../../../packages/protocol/src/index";
import { Actor, toneOf } from "./actor";
import { Pack, Painter } from "./paint";
import { type Pose, rest } from "./pose";
import type { GoldInfo, Place } from "./gold";
import { Cat } from "./cat";
import { type Between, Puppet, type Stand } from "./puppet";
import type { Spot } from "./roam";
import { read, type Track } from "./voice";

export interface Cue { at: number; mood?: Mood; say?: string; text?: string; last?: boolean; heard?: number; purr?: boolean; look?: { yaw: number; pitch: number } | null; music?: number; night?: number; touch?: { x: number; y: number } | null; go?: Spot; cat?: "meow" | "chirp" | "trill" }
const canvas = document.getElementById("benny") as HTMLCanvasElement, size = Number(new URLSearchParams(location.search).get("size") ?? 1);
canvas.width = 1280 * size; canvas.height = 800 * size;
const paint = new Painter(canvas), pack = await Pack.load<GoldInfo>("/benny/");
const seeded = (n: number) => () => { n = (n + 0x6d2b79f5) | 0; let t = Math.imul(n ^ (n >>> 15), 1 | n); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
if (pack) {
  const puppet = new Puppet(paint, pack, rest());
  paint.gl.clearColor(0.984, 0.804, 0.659, 1);
  const shoot = ({ phase = 0.5, go = 1, stretch = 1, from = "sit", to = from, u = 0, ...pose }: Partial<Pose & Between & { phase: number; go: number; stretch: number }>, place: Partial<Place> = {}, zoom = 1, x = 640, y = 400) => {
    puppet.pose = { ...rest(), ...pose }; Object.assign(puppet, { phase, go, stretch }); puppet.settle(); puppet.update({ from, to, u }, { x: 640, y: 742, k: 1.07, ...place }, 1 / 60, 0);
    paint.begin(x, y, zoom); puppet.draw();
  };
  shoot({});
  /** A whole scene with him on his stage, as on the page. */
  const live = async (cues: Cue[], seed = 7, start?: Spot, stand?: Stand) => {
    const cat = new Cat(paint, pack, start, seeded(seed)), sounds = new Map<string, AudioBuffer>(), ctx = new OfflineAudioContext(1, 1, 24000); let t = 0, next = 0;
    if (stand) cat.roam.stance.at = cat.roam.stance.goal = stand;
    for (const c of cues) if (c.say) sounds.set(c.say, await ctx.decodeAudioData(await (await fetch(c.say)).arrayBuffer()));
    return (draw: boolean) => {
      while (next < cues.length && cues[next].at <= t) {
        const c = cues[next++], from = c.at; if (c.mood) { cat.setMood(c.mood); if (c.mood !== "talking") cat.actor.hush(); } if (c.purr !== undefined) cat.actor.purring = c.purr; if (c.heard !== undefined) cat.hear(c.heard); if (c.music !== undefined) cat.actor.music = c.music; if (c.night !== undefined) cat.night = c.night; if (c.touch !== undefined) cat.actor.touch = c.touch; if (c.go) cat.roam.travel(c.go);
        if (c.say) { const b = sounds.get(c.say)!; cat.setMood("talking"); cat.say({ samples: b.getChannelData(0), rate: b.sampleRate, track: read(b.getChannelData(0), b.sampleRate), text: c.text ?? "", heard: () => t - from, last: c.last ?? true, cat: c.cat }); }
      }
      cat.step(1 / 60); t += 1 / 60; if (draw) { paint.begin(); cat.draw(); }
      return { stance: cat.roam.stance.at, spot: cat.roam.spot };
    };
  };
  const scene = async (cues: Cue[], seed = 7) => {
    const actor = new Actor(seeded(seed)), tracks = new Map<string, Track>(), ctx = new OfflineAudioContext(1, 1, 24000); let t = 0, next = 0;
    for (const c of cues) if (c.say) { const b = await ctx.decodeAudioData(await (await fetch(c.say)).arrayBuffer()); tracks.set(c.say, read(b.getChannelData(0), b.sampleRate)); }
    puppet.pose = actor.pose; puppet.settle();
    return (draw: boolean) => {
      while (next < cues.length && cues[next].at <= t) { const c = cues[next++], from = c.at; if (c.mood) actor.mood = c.mood; if (c.purr !== undefined) actor.purring = c.purr; if (c.heard !== undefined) actor.heard = c.heard; if (c.say) { actor.mood = "talking"; actor.say({ track: tracks.get(c.say)!, tone: toneOf(c.text ?? ""), at: () => t - from, last: c.last ?? true }); } }
      actor.idleEars(); actor.update(1 / 60); puppet.update({ from: "sit", to: "sit", u: 0 }, { x: 640, y: 742, k: 1.07 }, 1 / 60, t); t += 1 / 60;
      if (draw) { paint.begin(); puppet.draw(); }
    };
  };
  Object.assign(window, { shoot, scene, live, puppet, paint });
}
document.body.dataset.ready = "1";
