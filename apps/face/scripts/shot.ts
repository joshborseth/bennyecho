/** Screenshots of the running page. Usage: bun scripts/shot.ts <folder> name=query [name=query ...] */
import { chromium } from "playwright-core";
import { chrome, drawing } from "./browser";

const [out, ...jobs] = process.argv.slice(2);
const browser = await chromium.launch({
  executablePath: chrome,
  args: [...drawing, "--autoplay-policy=no-user-gesture-required"],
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
