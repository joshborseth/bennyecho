/** Pictures of single poses, side by side. Usage: bun scripts/lab.ts OUT.png '[{"yaw":10}, ...]' [columns] [x y width height] */
import { chromium } from "playwright-core";
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const [out, poses, columns = "4", x = "330", y = "0", w = "620", h = "800", scale = "0.6"] = process.argv.slice(2), cache = `${homedir()}/.cache/ms-playwright`;
const chrome = process.env.CHROME ?? `${cache}/${readdirSync(cache).find((d) => d.startsWith("chromium_headless_shell"))}/chrome-headless-shell-linux64/chrome-headless-shell`;
const server = await createServer({ root: fileURLToPath(new URL("..", import.meta.url)), logLevel: "error", cacheDir: "node_modules/.vite-lab", server: { host: "127.0.0.1", port: 5310, hmr: false } });
await server.listen();
const browser = await chromium.launch({ executablePath: chrome, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (m) => console.log(m.text().slice(0, 900))); page.on("pageerror", (e) => console.log(String(e.stack).slice(0, 900)));
  await page.goto(`${server.resolvedUrls!.local[0]}lab.html`);
  await page.waitForSelector("body[data-ready]", { timeout: 30000, state: "attached" });
  const url = await page.evaluate(([list, cols, x, y, w, h, s]) => {
    const L = JSON.parse(list as string), c = Number(cols), cw = Number(w) * Number(s), ch = Number(h) * Number(s), sheet = document.createElement("canvas"), g = sheet.getContext("2d")!, one = document.getElementById("benny") as HTMLCanvasElement;
    sheet.width = cw * c; sheet.height = ch * Math.ceil(L.length / c); g.imageSmoothingQuality = "high";
    L.forEach((p: { place?: object; zoom?: number; at?: number[] }, i: number) => { const { place, zoom, at, ...pose } = p; (window as unknown as { shoot: Function }).shoot(pose, place, zoom, ...(at ?? [])); g.drawImage(one, Number(x), Number(y), Number(w), Number(h), (i % c) * cw, Math.floor(i / c) * ch, cw, ch); });
    return sheet.toDataURL("image/png");
  }, [poses, columns, x, y, w, h, scale]);
  await Bun.write(out, Buffer.from(url.split(",")[1], "base64"));
} finally { await browser.close(); await server.close(); }
