/**
 * Films a scene picture by picture, so it is smooth however slow this machine is. Usage: bun scripts/film.ts OUT.mp4 SCENE.json [seconds from] [to]
 * SCENE: { "seconds": 20, "cues": [{ "at": 1, "mood": "listening" }, { "at": 4, "say": "/abs/voice.wav", "text": "Hello!" }], "sounds": [{ "at": 0, "file": "...", "volume": 0.5 }] }
 */
import { chromium } from "playwright-core";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const [out, file, from = "0", to] = process.argv.slice(2), scene = await Bun.file(file).json(), size = Number(process.env.SIZE ?? 1), workers = Number(process.env.WORKERS ?? 8);
const first = Math.round(Number(from) * 60), last = Math.round(Number(to ?? scene.seconds) * 60), work = `${homedir()}/.cache/benny-film-${process.pid}`, cache = `${homedir()}/.cache/ms-playwright`;
const chrome = process.env.CHROME ?? `${cache}/${readdirSync(cache).find((d) => d.startsWith("chromium_headless_shell"))}/chrome-headless-shell-linux64/chrome-headless-shell`;
mkdirSync(work, { recursive: true });
const sounds: { at: number; file: string; volume?: number }[] = [...(scene.sounds ?? []), ...scene.cues.filter((c: { say?: string }) => c.say).map((c: { at: number; say: string }) => ({ at: c.at, file: c.say }))];
const files = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (r) => new Response(Bun.file(decodeURIComponent(new URL(r.url).pathname)), { headers: { "access-control-allow-origin": "*" } }) });
const server = await createServer({ root: fileURLToPath(new URL("..", import.meta.url)), logLevel: "error", cacheDir: `node_modules/.vite-film-${process.pid}`, optimizeDeps: { noDiscovery: true }, server: { host: "127.0.0.1", port: 5400 + (process.pid % 90), hmr: false } });
await server.listen();
const browser = await chromium.launch({ executablePath: chrome, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const cues = scene.cues.map((c: { say?: string }) => (c.say ? { ...c, say: `http://127.0.0.1:${files.port}${c.say}` } : c)), began = performance.now(); let done = 0;
try {
  await Promise.all(Array.from({ length: workers }, async (_, w) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on("pageerror", (e) => console.log(String(e.stack).slice(0, 600))); page.on("console", (m) => { if (m.type() === "error") console.log(m.text().slice(0, 600)); });
    await page.goto(`${server.resolvedUrls!.local[0]}lab.html?size=${size}`);
    await page.waitForSelector("body[data-ready]", { timeout: 60000, state: "attached" });
    await page.evaluate(async ([c, seed, live, start, stand]) => { const g = window as unknown as Record<string, unknown>; g.go = await (g[live ? "live" : "scene"] as Function)(c, seed, start, stand); g.at = 0; }, [cues, scene.seed ?? 7, scene.live ?? false, scene.start, scene.stand]);
    // Every page plays the whole scene, but each paints only its own part.
    const n = last - first, a = first + Math.floor((n * w) / workers), b = first + Math.floor((n * (w + 1)) / workers);
    for (let f = a; f < b; f += 6) {
      const pictures = await page.evaluate(([from, to]) => { const g = window as unknown as { go(draw: boolean): void; at: number }, c = document.getElementById("benny") as HTMLCanvasElement, r: string[] = []; for (; g.at < to; g.at++) { const draw = g.at >= from; g.go(draw); if (draw) r.push(c.toDataURL("image/png").slice(22)); } return r; }, [f, Math.min(b, f + 6)]);
      await Promise.all(pictures.map((p, i) => Bun.write(`${work}/${String(f + i - first).padStart(6, "0")}.png`, Buffer.from(p, "base64"))));
      done += pictures.length;
    }
    await page.close();
  }));
  console.log(`${done} pictures in ${((performance.now() - began) / 1000).toFixed(0)} s`);
  const heard = sounds.filter((s) => s.at < last / 60), inputs = heard.flatMap((s) => ["-i", s.file]), mix = heard.map((s, i) => `[${i + 1}:a]aresample=48000,volume=${s.volume ?? 1},adelay=${Math.max(0, Math.round(s.at * 1000 - (first / 60) * 1000))}:all=1[a${i}]`).join(";") + (heard.length ? `;${heard.map((_, i) => `[a${i}]`).join("")}amix=inputs=${heard.length}:normalize=0,apad[a]` : "");
  // Exact colours: the usual conversion turns his white slightly yellow.
  const run = Bun.spawnSync(["ffmpeg", "-v", "error", "-y", "-framerate", "60", "-i", `${work}/%06d.png`, ...inputs, ...(heard.length ? ["-filter_complex", mix, "-map", "0:v", "-map", "[a]", "-c:a", "aac", "-b:a", "192k", "-shortest"] : []), "-vf", `scale=1280:800:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv420p`, "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-c:v", "libx264", "-crf", "15", "-preset", "medium", "-movflags", "+faststart", out]);
  if (run.exitCode) console.log(run.stderr.toString()); else console.log(`${out} ${(Bun.file(out).size / 1e6).toFixed(1)} MB, ${basename(file)}`);
} finally { await browser.close(); await server.close(); files.stop(); rmSync(work, { recursive: true, force: true }); rmSync(fileURLToPath(new URL(`../node_modules/.vite-film-${process.pid}`, import.meta.url)), { recursive: true, force: true }); }
