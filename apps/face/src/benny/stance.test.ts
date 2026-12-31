import { expect, test } from "bun:test";
import { Stance, way } from "./stance";

const live = (s: Stance, seconds: number) => { for (let i = 0; i < seconds * 60; i++) s.update(1 / 60); };

test("he gets from pose to pose the way a cat does", () => {
  expect(way("curl", "sit")).toEqual(["wake", "half", "sit"]);
  expect(way("walk", "walkL")).toEqual(["quarter", "sit", "quarterL", "walkL"]);
  expect(way("sit", "sit")).toEqual([]);
});
test("called back halfway he turns round, without a jump", () => {
  const s = new Stance("sit"); s.goal = "quarter"; live(s, 0.25); const { u } = s.between; expect(u).toBeGreaterThan(0.2); expect(u).toBeLessThan(0.9);
  s.goal = "sit"; s.update(1 / 60); const b = s.between; expect([b.from, b.to]).toEqual(["quarter", "sit"]); expect(Math.abs(1 - b.u - u)).toBeLessThan(0.12);
  live(s, 1); expect(s.is("sit")).toBe(true);
});
