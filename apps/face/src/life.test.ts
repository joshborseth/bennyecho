import { expect, test } from "bun:test";
import { chooseMood } from "./life";

const calm = { hubMood: "idle", listening: false, speaking: false, quiet: 0, petting: false, night: false, music: false } as const;

test("listening beats everything, so he always shows when the microphone is on", () => {
  expect(chooseMood({ ...calm, listening: true, speaking: true, petting: true, hubMood: "thinking" })).toBe("listening");
});
test("talking follows real sound, not the hub's word for it", () => {
  expect(chooseMood({ ...calm, hubMood: "talking" })).toBe("idle");
  expect(chooseMood({ ...calm, speaking: true })).toBe("talking");
});
test("he naps sooner at night, and never while music plays", () => {
  expect(chooseMood({ ...calm, quiet: 120 })).toBe("idle");
  expect(chooseMood({ ...calm, quiet: 120, night: true })).toBe("sleepy");
  expect(chooseMood({ ...calm, quiet: 9999, night: true, music: true })).toBe("idle");
});
