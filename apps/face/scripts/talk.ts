/**
 * Runs the page against a running hub and says things to it, with a picture after each answer.
 * Usage, after scripts/hub-dev.sh at the root: bun scripts/talk.ts <folder> "what time is it" ["set a timer..." ...]
 */
import { chromium } from "playwright-core";
import { homedir } from "node:os";

const [out, ...lines] = process.argv.slice(2);
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? `${homedir()}/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`,
  args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required", "--disable-audio-output"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("console", (m) => { if (["error", "warning"].includes(m.type())) console.log("page:", m.text().slice(0, 400)); });
page.on("pageerror", (e) => console.log("page:", String(e).slice(0, 400)));
await page.addInitScript(() => {
  const real = window.WebSocket, log: string[] = ((window as any).heard = []);
  window.WebSocket = class extends real {
    constructor(...a: ConstructorParameters<typeof WebSocket>) {
      super(...a);
      this.addEventListener("message", ({ data }) => log.push(typeof data === "string" ? data : `<${(data as ArrayBuffer).byteLength} bytes of sound>`));
    }
  };
});
await page.goto(process.env.PAGE ?? "http://127.0.0.1:5199/");
await page.waitForFunction(() => (window as any).link?.online, undefined, { timeout: 10000 });
for (const [i, line] of lines.entries()) {
  const from = await page.evaluate(() => (window as any).heard.length), t = Date.now();
  await page.evaluate((text) => (window as any).ask(text), line);
  await page.waitForFunction((n) => (window as any).heard.slice(n).some((m: string) => m.includes('"type":"say"')), from, { timeout: 30000 }).catch(() => console.log("no answer"));
  console.log(`\n> ${line}   (${Date.now() - t} ms to his first sentence)`);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/talk-${i}.png` });
  await page.waitForFunction(() => !(window as any).speaker.speaking, undefined, { timeout: 40000 });
  await page.waitForTimeout(300);
  for (const m of await page.evaluate((n) => (window as any).heard.slice(n), from)) console.log("  ", String(m).slice(0, 220));
}
console.log("frames a second:", await page.evaluate(() => (window as any).benny.fps));
await browser.close();
