/** The browser these scripts drive: the headless Chromium that Playwright downloads, on a Mac or on Linux. CHROME names another one. */
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";

const mac = process.platform === "darwin", cache = `${homedir()}/${mac ? "Library/Caches" : ".cache"}/ms-playwright`;

function find(): string {
  if (process.env.CHROME) return process.env.CHROME;
  const folders = existsSync(cache) ? readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell")).sort().reverse() : [];
  for (const folder of folders) for (const inner of readdirSync(`${cache}/${folder}`)) { const file = `${cache}/${folder}/${inner}/chrome-headless-shell`; if (existsSync(file)) return file; }
  throw new Error("No headless Chromium in " + cache + ". Run `bunx playwright install chromium-headless-shell`, or set CHROME.");
}

export const chrome = find();
/** Without a graphics chip: slower, and the same on every machine. */
export const soft = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
/** With the graphics chip, which is about 20 times faster for him. SOFT=1 goes without. */
export const drawing = process.env.SOFT ? soft : mac ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] : ["--use-gl=angle", "--use-angle=gl-egl", "--ignore-gpu-blocklist"];
