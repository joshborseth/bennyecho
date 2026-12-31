import { expect, test } from "bun:test";
import { FLOOR, Roamer, sizeAt, type Spot } from "./roam";

let seed = 1;
const dice = () => (seed = (seed * 16807) % 2147483647) / 2147483647, DT = 1 / 60;
const start = (): Spot => ({ x: 1040, y: 770, s: sizeAt(770) }), make = () => new Roamer(150, start(), dice);
const LEDGE = { ...FLOOR, ledge: { left: 470, right: 520, y: 433, s: 0.44 } }, DOCK = { ...FLOOR, ledge: { left: 110, right: 540, y: 676, s: 0.6 } };
const live = (cat: Roamer, seconds: number, each: (t: number) => void = () => {}) => { for (let i = 0; i < seconds * 60; i++) { cat.update(DT); each(i / 60); } };

test("whatever happens, he never jumps from one place to another between two pictures", () => {
  const cat = make(), seen = new Set<string>(); let was = cat.spot, lift = 0;
  live(cat, 3600, (t) => {
    cat.mood = t % 97 > 90 ? "listening" : t % 611 > 560 ? "sleepy" : t % 61 > 58 ? "talking" : "idle";
    cat.room = t % 300 > 280 ? FLOOR : t % 600 > 300 ? DOCK : LEDGE;
    const p = cat.spot, far = Math.hypot(p.x - was.x, p.y - was.y); seen.add(cat.stance.at);
    // On his feet he walks; only a leap is fast, and even that takes a dozen pictures.
    expect(far).toBeLessThan(cat.lift > 0 || lift > 0 ? 60 : 8); expect(Math.abs(p.s - was.s)).toBeLessThan(0.08); expect(Math.abs(cat.lift - lift)).toBeLessThan(40);
    was = p; lift = cat.lift;
  });
  for (const s of ["sit", "half", "lie", "wake", "curl", "quarter", "walk", "stretch", "quarterL", "walkL"]) expect(seen).toContain(s);
});

test("he only moves over the floor while his legs walk", () => {
  const cat = make(); let was = cat.spot.x, phase = cat.phase; expect(cat.travel({ x: 740, y: 770, s: sizeAt(770) })).toBe(true);
  live(cat, 12, () => { const moved = Math.abs(cat.spot.x - was), legs = Math.abs(cat.phase - phase); if (moved > 0.01) { expect(cat.stance.is("walkL")).toBe(true); expect(legs).toBeGreaterThan(0); } was = cat.spot.x; phase = cat.phase; });
  expect(Math.round(cat.spot.x)).toBe(740); expect(cat.stance.is("sit")).toBe(true);
});

test("when a screen opens where he sits, he leaves at once and stays on the floor", () => {
  const cat = make(); cat.room = LEDGE; cat.spot = { x: 500, y: 433, s: 0.44 }; cat.update(DT); cat.room = FLOOR;
  live(cat, 4); expect(cat.allowed(cat.spot)).toBe(true);
  live(cat, 300, () => { if (!cat.moving) expect(cat.allowed(cat.spot)).toBe(true); });
});

test("called while walking, he stops soon and turns to you", () => {
  const cat = make(); cat.travel({ x: 740, y: 770, s: sizeAt(770) }); live(cat, 1.6); expect(cat.moving).toBe(true);
  cat.mood = "listening"; live(cat, 2.2); expect(cat.stance.is("sit")).toBe(true); expect(cat.spot.x).toBeGreaterThan(745);
});

test("called while asleep, he sits up within three seconds, and by himself he sleeps on", () => {
  const cat = make(); cat.sleep({ x: 850, y: 772, s: sizeAt(772) }); cat.mood = "sleepy"; live(cat, 60); expect(cat.stance.is("curl")).toBe(true);
  cat.mood = "listening"; live(cat, 3); expect(cat.stance.is("sit")).toBe(true);
});

test("he lies down where there is room for him, away from the microphone button", () => {
  const cat = make(); cat.mood = "sleepy"; live(cat, 40); expect(cat.stance.is("curl")).toBe(true); expect(cat.spot.x).toBeLessThan(880);
});
