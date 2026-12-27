/** Uses the interface like a hand would, on the demo page, and checks that each thing really happens. Usage: bun scripts/ui-check.ts */
import { chromium, type Page } from "playwright-core";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const server = await createServer({
  root: fileURLToPath(new URL("..", import.meta.url)), logLevel: "error", cacheDir: "node_modules/.vite-ui-check", optimizeDeps: { noDiscovery: true },
  server: { host: "127.0.0.1", port: 5297, strictPort: true, hmr: false },
});
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? `${homedir()}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell` });

type Sent = { type: string; do?: Record<string, unknown> } & Record<string, unknown>;
interface Hand { page: Page; sent: Sent[]; press(label: string): Promise<void>; see(text: string | RegExp): Promise<void>; gone(text: string | RegExp): Promise<void>; expect(what: boolean, why: string): void }
const jobs: Record<string, [string, (h: Hand) => Promise<void>]> = {
  "the dock opens every place, and home closes it": ["home", async ({ press, see, page, sent, expect }) => {
    for (const [name, words] of [["Music", "Harvest Moon"], ["Lights", "Sofa lamp"], ["Timers", "New timer"], ["Agents", "Offline playlists"]] as const) { await press(name); await see(words); }
    await press("Home");
    await see("Saturday, December 26");
    await page.waitForTimeout(100);
    const open = new Set<unknown>();
    for (const m of sent) { if (m.type === "panel.open") open.add(m.panel); if (m.type === "panel.close") open.delete(m.panel); }
    expect([...open].join() === "weather", `panels still open: ${[...open]}`);
  }],
  "a lamp turns off with a tap and dims with a drag": ["lights", async ({ page, see, sent, expect }) => {
    const lamp = page.locator(".view.on .lamp", { hasText: "Sofa lamp" }), box = (await lamp.boundingBox())!;
    await page.mouse.click(box.x + 40, box.y + 40);
    await page.locator(".lamp:not(.on)", { hasText: "Sofa lamp" }).waitFor({ timeout: 2000 });
    await page.mouse.click(box.x + 40, box.y + 40);
    await see("70%");
    await page.mouse.move(box.x + 150, box.y + 40);
    await page.mouse.down();
    await page.mouse.move(box.x + 60, box.y + 42, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    const last = sent.filter((m) => m.type === "tap").at(-1)?.do as { brightness?: number } | undefined, shown = await lamp.innerText();
    expect(typeof last?.brightness === "number" && last.brightness < 50 && shown.includes(`${last.brightness}%`), `sent ${JSON.stringify(last)}, shows ${shown}`);
  }],
  "everything off": ["lights", async ({ press, page }) => { await press("All off"); await page.waitForFunction(() => document.querySelectorAll(".view.on .lamp.on").length === 0, undefined, { timeout: 2000 }); }],
  "a timer starts, pauses, gets a minute, and stops": ["timers-none", async ({ press, see, gone }) => {
    await press("Start 5"); await see(/^(5:00|4:\d\d)$/); await press("Pause"); await see(/paused/); await press("Add a minute"); await see(/^(6:00|5:\d\d)$/); await press("Go on"); await press("Stop this timer"); await gone(/^5:\d\d$/);
  }],
  "searching finds a song and plays it": ["music", async ({ press, see, page, sent, expect }) => {
    await press("Search");
    for (const k of "vienna") await page.locator(`.keyboard button[aria-label="${k}"]`).click();
    await page.locator('.keyboard button[aria-label="Search"]').click();
    await see("Billy Joel");
    await page.locator(".view.on .item", { hasText: "Vienna" }).click();
    await page.locator(".view.on .playing", { hasText: "Vienna" }).waitFor({ timeout: 2000 });
    expect(sent.some((m) => m.do?.what === "music.play"), "nothing was asked to play");
  }],
  "music moves to the Echo": ["music", async ({ press, see }) => { await press("Living room TV"); await press("This Echo"); await see("This Echo"); }],
  "an agent's question is answered only after a yes": ["agents", async ({ press, see, sent, expect }) => {
    await press("Offline playlists"); await press("Keep them forever"); await see("Should I?");
    expect(!sent.some((m) => m.type === "answer"), "it was answered without asking");
    await press("Yes"); await see("Yes. On it.");
    expect(sent.filter((m) => m.type === "answer" && m.yes === true).length === 1, "no single yes was sent");
  }],
  "a yes after the time is up does nothing": ["ask-too-late", async ({ page, sent, expect, see }) => {
    await see("No answer, so I left it.");
    await page.evaluate(() => (document.querySelector('.modal button[aria-label="Yes"]') as HTMLElement).click());
    expect(!sent.some((m) => m.type === "answer"), "the late yes was sent");
  }],
  "a ringing timer stops": ["ringing", async ({ press, gone, sent, expect }) => { await press("Stop"); await gone("Time's up"); expect(sent.some((m) => m.type === "timer.cancel"), "the hub was not told"); }],
  "the look can be set": ["settings", async ({ press, page }) => { await press("Day"); await page.waitForFunction(() => document.documentElement.dataset.look === "day", undefined, { timeout: 2000 }); }],
};

let failed = 0;
await Promise.all(Object.entries(jobs).map(async ([name, [state, job]]) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }), sent: Sent[] = [], wrong: string[] = [];
  page.setDefaultTimeout(6000);
  page.on("pageerror", (e) => wrong.push(String(e).slice(0, 200)));
  page.on("console", (m) => { const t = m.text(); if (t.startsWith("send ")) sent.push(JSON.parse(t.slice(5)) as Sent); else if (m.type() === "error") wrong.push(t.slice(0, 200)); });
  const seen = (text: string | RegExp) => page.locator(".bny").getByText(text, typeof text === "string" ? { exact: false } : {}).filter({ visible: true }).first();
  try {
    await page.goto(`http://127.0.0.1:5297/ui.html?state=${state}`);
    await page.waitForSelector("body[data-ready]", { state: "attached" });
    await job({
      page, sent, press: (label) => page.locator(`.bny button[aria-label^="${label}" i]`).filter({ visible: true }).first().click(),
      see: (t) => seen(t).waitFor(), gone: (t) => page.locator(".bny").getByText(t).filter({ visible: true }).first().waitFor({ state: "detached" }),
      expect: (ok, why) => { if (!ok) wrong.push(why); },
    });
  } catch (e) { wrong.push(String(e).split("\n").slice(0, 3).join(" ").slice(0, 300)); }
  if (wrong.length) failed++;
  console.log(wrong.length ? `FAIL ${name}\n  ${wrong.join("\n  ")}` : `ok   ${name}`);
  await page.close();
}));
await browser.close();
await server.close();
console.log(`${Object.keys(jobs).length - failed} of ${Object.keys(jobs).length} work`);
process.exit(failed ? 1 : 0);
