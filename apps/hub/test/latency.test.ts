import { afterEach, expect, test } from "bun:test";
import { type Home, openHome } from "./home.ts";

/**
 * How long after the end of his words the first sound leaves for the screen. The
 * fakes are only as fast as told, so this measures the hub and not the real voice
 * or the real Claude. `bun test test/latency.test.ts` prints the numbers.
 */
let home: Home;
afterEach(async () => home.stop());

const measure = async (rounds: number): Promise<{ median: number; worst: number }> => {
  const { screen } = home;
  const times: number[] = [];
  for (let i = 0; i < rounds; i++) {
    screen.firstAudioAt = null;
    const turn = screen.startTalking();
    const said = performance.now();
    screen.stopTalking(turn, "what should I cook tonight");
    await screen.until(() => screen.firstAudioAt !== null);
    times.push((screen.firstAudioAt ?? 0) - said);
    await screen.until(() => screen.latest("mood")?.mood === "idle");
  }
  times.sort((a, b) => a - b);
  return { median: times[Math.floor(times.length / 2)] ?? 0, worst: times.at(-1) ?? 0 };
};
const show = (what: string, { median, worst }: { median: number; worst: number }) => console.log(`${what}: median ${median.toFixed(1)} ms, worst ${worst.toFixed(1)} ms`);

const ANSWER = "Make the salmon tonight, it's the last day for it. Lemon, dill, ten minutes in a hot pan. I'll supervise from the counter.";

test("the hub itself adds almost nothing", async () => {
  home = await openHome();
  home.claude.script = () => ANSWER;
  await measure(5);
  const result = await measure(40);
  show("hub alone, instant services", result);
  expect(result.median).toBeLessThan(60);
});

test("with services as slow as real ones, the first word waits for one sentence and not the whole answer", async () => {
  home = await openHome();
  home.voice.transcribeMs = 150;
  home.voice.speakMs = 200;
  home.claude.script = () => ({ blocks: [ANSWER], firstTokenMs: 700, tokenMs: 20 });
  await measure(1);
  const result = await measure(6);
  // The first sentence is ten words long.
  const services = 150 + 700 + 9 * 20 + 200;
  show(`services that take ${services} ms up to the first sentence`, result);
  expect(result.median).toBeLessThan(services + 120);
}, 20_000);
