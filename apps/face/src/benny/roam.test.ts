import { expect, test } from "bun:test";
import { type Clips, FLOOR, Roamer, sizeAt, type Spot } from "./roam";

const line = (frames: number, far: number) => Array.from({ length: frames + 1 }, (_, i) => (far * i) / frames);
const clips: Clips = {
  ...Object.fromEntries(["idle1", "idle2", "idle3", "talk1", "talk2", "talk3", "talk4", "listen_in", "listen", "listen_out", "happy_in", "happy", "happy_out", "lie", "sleep", "getup"].map((n) => [n, { frames: 30, loop: false }])),
  goL: { frames: 60, loop: false, path: line(60, -0.4) }, walkL: { frames: 24, loop: true, path: line(24, -0.37) }, stopL: { frames: 72, loop: false, path: line(72, -0.37) },
  goR: { frames: 60, loop: false, path: line(60, 0.4) }, walkR: { frames: 24, loop: true, path: line(24, 0.37) }, stopR: { frames: 72, loop: false, path: line(72, 0.37) },
  hopL: { frames: 63, loop: false, air: [19, 34] }, hopR: { frames: 63, loop: false, air: [19, 34] },
};
let seed = 1;
const dice = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const start = (): Spot => ({ x: 1040, y: 770, s: sizeAt(770) });
const make = () => new Roamer(clips, 461, start(), dice);
const LEDGE = { ...FLOOR, ledge: { left: 470, right: 520, y: 433, s: 0.44 } }, DOCK = { ...FLOOR, ledge: { left: 110, right: 540, y: 676, s: 0.6 } };

test("wherever he goes, he never jumps from one place to another between two pictures", () => {
  const cat = make();
  cat.room = LEDGE;
  let was = cat.spot, seen = new Set<string>();
  for (let i = 0; i < 4000; i++) {
    cat.mood = i % 97 > 80 ? "listening" : i % 211 > 190 ? "sleepy" : i % 151 > 140 ? "happy" : i % 61 > 55 ? "talking" : "idle";
    cat.room = i % 300 > 250 ? FLOOR : i % 600 > 300 ? DOCK : LEDGE;
    if (cat.mood === "listening") cat.halt();
    const step = cat.next();
    seen.add(step.clip);
    for (let f = 0; f < step.frames; f++) {
      const p = step.place(f);
      expect(Math.hypot(p.x - was.x, p.y - was.y)).toBeLessThan(75);
      expect(Math.abs(p.s - was.s)).toBeLessThan(0.08);
      was = p;
    }
    expect(Math.hypot(cat.spot.x - was.x, cat.spot.y - was.y)).toBeLessThan(12);
  }
  for (const n of ["goL", "goR", "walkL", "walkR", "stopL", "stopR", "hopL", "hopR", "lie", "sleep", "getup", "listen", "happy", "talk1"]) expect(seen.has(n)).toBe(true);
});

test("each clip starts in the pose the last one ended in", () => {
  const begins: Record<string, string> = { go: "sit", walk: "walk", stop: "walk", hop: "sit", listen: "heed", listen_out: "heed", happy: "bliss", happy_out: "bliss", sleep: "lie", getup: "lie" };
  const cat = make();
  cat.room = LEDGE;
  for (let i = 0, pose = cat.pose; i < 3000; i++) {
    cat.mood = (["idle", "idle", "listening", "talking", "happy", "sleepy", "idle"] as const)[Math.floor(i / 7) % 7];
    if (cat.mood !== "idle") cat.halt();
    const { clip } = cat.next();
    expect(pose).toBe((begins[clip] ?? begins[clip.replace(/[LR]$/, "")] ?? "sit") as typeof pose);
    pose = cat.pose;
  }
});

test("when a screen opens where he sits, he leaves at once and stays on the floor", () => {
  const cat = make();
  cat.room = LEDGE;
  cat.spot = { x: 500, y: 433, s: 0.44 };
  cat.room = FLOOR;
  expect(cat.next().clip).toBe("hopR");
  for (let i = 0; i < 500; i++) { cat.next(); if (cat.pose === "sit") expect(cat.allowed(cat.spot)).toBe(true); }
});

test("called while walking, he stops at the next step and then listens", () => {
  const cat = make();
  expect(cat.travel({ x: 740, y: 770, s: sizeAt(770) })).toBe(true);
  expect(cat.next().clip).toBe("goL");
  cat.mood = "listening";
  cat.halt();
  expect([cat.next().clip, cat.next().clip, cat.next().clip]).toEqual(["stopL", "listen_in", "listen"]);
});
