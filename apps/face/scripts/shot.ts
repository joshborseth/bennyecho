/** Screenshots of the running page. Usage: bun scripts/shot.ts <folder> name=query [name=query ...] */
import { chromium } from "playwright-core";
import { homedir } from "node:os";

const [out, ...jobs] = process.argv.slice(2);
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? `${homedir()}/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`,
  args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"],
});
await Promise.all(jobs.map(async (job) => {
  const [name, ...rest] = job.split("=");
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) console.log(name, m.text().slice(0, 600)); });
  page.on("pageerror", (e) => console.log(name, String(e).slice(0, 600)));
  await page.goto(`${process.env.PAGE ?? "http://127.0.0.1:5199/"}?${rest.join("=")}`);
  await page.waitForSelector("body[data-ready]", { timeout: 20000, state: "attached" }).catch(() => console.log(name, "not ready"));
  await page.waitForTimeout(Number(process.env.WAIT ?? 900));
  await page.screenshot({ path: `${out}/${name}.png` });
  await page.close();
}));
await browser.close();
