import { expect, test } from "bun:test";
import { toneOf } from "./actor";
import { Spring } from "./spring";
import { at, imagine, read } from "./voice";

/** Two hummed syllables with a silence between them. */
const RATE = 24000, hum = Float32Array.from({ length: RATE * 1.5 }, (_, i) => { const t = i / RATE, on = (t > 0.2 && t < 0.5) || (t > 0.9 && t < 1.2); if (!on) return 0; let v = 0; for (let h = 1; h < 24; h++) v += Math.sin(2 * Math.PI * 130 * h * t) / h * (h * 130 > 500 && h * 130 < 1300 ? 2.5 : 1); return v * 0.15; });

test("his mouth opens with the voice and shuts in the silence", () => {
  const t = read(hum, RATE);
  expect(t.seconds).toBeCloseTo(1.5, 2);
  for (const s of [0.35, 1.05]) expect(at(t.open, s)).toBeGreaterThan(0.25);
  for (const s of [0.05, 0.7, 1.4]) expect(at(t.open, s)).toBeLessThan(0.05);
  expect(t.beats.length).toBe(2); expect(t.pauses.length).toBe(1);
});
test("silence, and no sound at all, are not a problem", () => {
  for (const n of [0, 1, 100, 24000]) for (const x of read(new Float32Array(n), RATE).open) expect(Number.isFinite(x)).toBe(true);
});
test("without sound his mouth still follows the words", () => {
  const t = imagine("Is that so?"); expect(Math.max(...t.open)).toBeGreaterThan(0.4); expect(at(t.open, t.seconds - 0.02)).toBeLessThan(0.1); expect(t.ending).toBeGreaterThan(0.3); imagine("");
});
test("he knows what kind of thing he says", () => {
  const said = { "Hey Josh!": "hello", "Good night, sleep well.": "night", "Sorry, I couldn't reach the lights.": "sorry", "Do you want some music?": "ask", "Sure, ten minutes.": "yes", "Let me think.": "hum", "It is three degrees.": "plain" } as const;
  for (const [text, tone] of Object.entries(said)) expect(toneOf(text)).toBe(tone);
});
test("a spring gets where it is going, however slow the screen is", () => {
  for (const dt of [1 / 120, 1 / 30, 0.05, 2]) { const s = new Spring(0, 3, 0.5); s.goal = 1; for (let t = 0; t < 6; t += dt) { s.step(dt); expect(Math.abs(s.x)).toBeLessThan(2); } expect(s.x).toBeCloseTo(1, 2); }
});
