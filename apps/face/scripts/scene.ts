/**
 * Films the real page while somebody talks with him, picture by picture, so the film is as smooth as the page is on a fast screen, however slow this machine is.
 * The hub, the loudspeaker, the microphone and the clock are played by this script; everything on the screen is the page itself.
 *
 * Usage: WORKERS=5 EVERY=1 bun scripts/scene.ts OUT.mp4 scripts/scenes/conv.json [seconds from] [to]. EVERY=6 paints only each sixth picture, for a quick look. SOFT=1 paints without a graphics driver, much slower.
 * SCENE: { "seconds": 20, "at": "2026-12-26T18:24:00", "query": "asleep", "events": [
 *   { "at": 0.5, "hub": { "type": "weather", ... } }, { "at": 1, "device": { "type": "listening", "on": true } }, { "at": 1.2, "speak": 1.8, "file": "you.wav" },
 *   { "at": 4, "say": "voice.wav", "text": "Hello!", "last": true }, { "at": 6, "run": "life.stir()" } ], "sounds": [{ "at": 0, "file": "music.wav", "volume": 0.3 }] }
 */
import { chromium } from "playwright-core";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

interface Event { at: number; hub?: object; device?: object; say?: string; text?: string; last?: boolean; speak?: number; file?: string; run?: string }
const [out, file, from = "0", to] = process.argv.slice(2), scene = (await Bun.file(file).json()) as { seconds: number; at?: string; seed?: number; query?: string; events: Event[]; sounds?: { at: number; file: string; volume?: number }[] };
const workers = Number(process.env.WORKERS ?? 5), every = Number(process.env.EVERY ?? 1), first = Math.round(Number(from) * 60), last = Math.round(Number(to ?? scene.seconds) * 60), work = `${homedir()}/.cache/benny-film-${process.pid}`, cache = `${homedir()}/.cache/ms-playwright`;
const chrome = process.env.CHROME ?? `${cache}/${readdirSync(cache).find((d) => d.startsWith("chromium_headless_shell"))}/chrome-headless-shell-linux64/chrome-headless-shell`;
mkdirSync(work, { recursive: true });
// Sound files are named from the folder of the scene.
const beside = (path: string) => resolve(dirname(file), path);
for (const e of scene.events) { if (e.say) e.say = beside(e.say); if (e.file) e.file = beside(e.file); }
for (const s of scene.sounds ?? []) s.file = beside(s.file);

/** Runs before the page: a clock that only moves when it is told to, and stand-ins for hub, loudspeaker and microphone. */
const stage = ({ begin, seed }: { begin: number; seed: number }) => {
  let now = 0, ids = 1, dice = seed; const real = setTimeout.bind(window); const timers = new Map<number, { at: number; every: number; run: () => void }>(), frames = new Map<number, (t: number) => void>(), W = window as any;
  const RealDate = Date; W.Date = class extends RealDate { constructor(...a: any[]) { if (a.length) super(...(a as [number])); else super(begin + now); } static now() { return begin + now; } };
  // Moments that nobody will look at are lived through, but not painted.
  const paint = WebGL2RenderingContext.prototype.drawElements; WebGL2RenderingContext.prototype.drawElements = function (...a) { if (W.film.paint) paint.apply(this, a); };
  performance.now = () => now; Math.random = () => { dice = (dice * 16807) % 2147483647; return dice / 2147483647; };
  W.setTimeout = (run: () => void, ms = 0) => { timers.set(ids, { at: now + Math.max(1, ms), every: 0, run }); return ids++; }; W.setInterval = (run: () => void, ms = 0) => { timers.set(ids, { at: now + Math.max(4, ms), every: Math.max(4, ms), run }); return ids++; }; W.clearTimeout = W.clearInterval = (id: number) => { timers.delete(id); };
  W.requestAnimationFrame = (run: (t: number) => void) => { frames.set(ids, run); return ids++; }; W.cancelAnimationFrame = (id: number) => { frames.delete(id); };
  const played: { at: number; url: string }[] = []; const Real = W.OfflineAudioContext;
  W.AudioContext = class {
    state = "running"; baseLatency = 0; outputLatency = 0; destination = {}; get currentTime() { return now / 1000; } resume() { return Promise.resolve(); }
    createGain() { return { gain: { value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {} }, connect(x: unknown) { return x; } }; }
    decodeAudioData(b: ArrayBuffer) { return new Real(1, 1, 24000).decodeAudioData(b); }
    createBufferSource() { const s: any = { buffer: null, loop: false, playbackRate: { value: 1 }, onended: null, connect(x: unknown) { return x; }, start() { if (!s.loop && s.buffer) s.id = W.setTimeout(() => s.onended?.(), (s.buffer.duration * 1000) / s.playbackRate.value); }, stop() { W.clearTimeout(s.id); } }; return s; }
  };
  let hub: any = null; W.WebSocket = class { static OPEN = 1; readyState = 1; binaryType = ""; onopen?: () => void; onmessage?: (m: { data: unknown }) => void; constructor() { hub = this; W.setTimeout(() => this.onopen?.(), 5); } send(m: unknown) { if (typeof m === "string" && m.includes('"hello"')) W.setTimeout(() => this.onmessage?.({ data: JSON.stringify({ type: "welcome", name: "Echo", now: new Date().toISOString() }) }), 5); } close() {} };
  const device = (detail: object) => window.dispatchEvent(new CustomEvent("benny-device", { detail }));
  W.BennyDevice = { name: "Echo", hubUrl: "ws://film", token: "", muted: false, volume: 0.6, startListening() { device({ type: "listening", on: true }); }, stopListening() { device({ type: "listening", on: false }); }, setSpeaking() {}, setMuted() {}, setBrightness() {}, openSettings() {} };
  W.film = {
    /** Until a sentence has been unpacked and read, which happens outside this clock. */
    async ready() { for (let i = 0; i < 400 && !W.speaker.current; i++) await new Promise((r) => real(r, 10)); },
    hub: (m: object) => hub?.onmessage?.({ data: JSON.stringify(m) }), device, turn: 0, seq: 0, paint: false,
    say(text: string, last: boolean, sound: ArrayBuffer) { this.hub({ type: "say", turn: `film${this.turn}`, seq: this.seq++, text, audio: true, last }); hub.onmessage({ data: sound }); if (last) this.turn++; },
    async step(ms: number) {
      now += ms;
      for (let n = 0; n < 50; n++) { const due = [...timers].filter(([, t]) => t.at <= now).sort((a, b) => a[1].at - b[1].at); if (!due.length) break; for (const [id, t] of due) { if (!timers.has(id)) continue; if (t.every) t.at += t.every; else timers.delete(id); t.run(); } }
      await Promise.resolve(); const run = [...frames.values()]; frames.clear(); for (const f of run) f(now);
      // Transitions of the interface move with the same clock.
      for (const a of document.getAnimations()) { const end = Number(a.effect?.getComputedTiming().endTime ?? 0); if (a.playState === "running") a.pause(); const t = Number(a.currentTime ?? 0) + ms; if (t >= end) a.finish(); else a.currentTime = t; }
    },
  };
};

const files = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (r) => new Response(Bun.file(decodeURIComponent(new URL(r.url).pathname)), { headers: { "access-control-allow-origin": "*" } }) });
const server = await createServer({ root: fileURLToPath(new URL("..", import.meta.url)), logLevel: "error", cacheDir: `node_modules/.vite-film-${process.pid}`, optimizeDeps: { noDiscovery: true }, server: { host: "127.0.0.1", port: 5500 + (process.pid % 90), hmr: false } });
await server.listen();
// A browser for each worker: pages of one browser wait for each other when they paint.
const browsers = await Promise.all(Array.from({ length: workers }, () => chromium.launch({ executablePath: chrome, args: !process.env.SOFT ? ["--use-gl=angle", "--use-angle=gl-egl", "--ignore-gpu-blocklist"] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] }))), began = performance.now(); let done = 0;
try {
  await Promise.all(Array.from({ length: workers }, async (_, w) => {
    const page = await browsers[w].newPage({ viewport: { width: 1280, height: 800 } }), n = last - first, a = first + Math.floor((n * w) / workers), b = first + Math.floor((n * (w + 1)) / workers); let next = 0;
    const eye = await page.context().newCDPSession(page);
    page.on("pageerror", (e) => console.log(String(e.stack).slice(0, 600))); page.on("console", (m) => { if (m.type() === "error") console.log(m.text().slice(0, 600)); });
    await page.addInitScript(stage, { begin: new Date(scene.at ?? "2026-12-26T18:24:00").getTime(), seed: scene.seed ?? 11 });
    await page.goto(`${server.resolvedUrls!.local[0]}?${scene.query ?? "here"}`);
    await page.waitForSelector("body[data-ready]", { timeout: 60000, state: "attached" }); await page.evaluate(() => document.fonts.ready.then(() => 0));
    const sounds = Object.fromEntries(scene.events.filter((e) => e.say).map((e) => [e.say, `http://127.0.0.1:${files.port}${e.say}`]));
    await page.evaluate(async (list) => { const g = window as any; g.sounds = {}; for (const [k, u] of Object.entries(list)) g.sounds[k] = await (await fetch(u!)).arrayBuffer(); }, sounds as Record<string, string>);
    for (let f = 0; f < b; f++) {
      const due: Event[] = []; while (next < scene.events.length && scene.events[next].at * 60 <= f) due.push(scene.events[next++]);
      const loud = scene.events.find((e) => e.speak && f / 60 >= e.at && f / 60 < e.at + e.speak), paint = f >= a && f % every === 0;
      await page.evaluate(async ({ due, loud, t, paint }) => {
        const g = window as any; g.film.paint = paint;
        for (const e of due) { if (e.hub) g.film.hub(e.hub); if (e.device) g.film.device(e.device); if (e.say) g.film.say(e.text ?? "", e.last ?? true, g.sounds[e.say].slice(0)); if (e.run) (0, eval)(e.run); }
        if (loud) g.film.device({ type: "level", value: Math.min(1, 0.25 + 0.6 * Math.abs(Math.sin(t * 9.1) * Math.sin(t * 3.3))) });
        if (due.some((e) => e.say)) await g.film.ready(); await g.film.step(1000 / 60);
      }, { due, loud: Boolean(loud), t: f / 60, paint });
      if (paint) { const { data } = await eye.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true }); writeFileSync(`${work}/${String(Math.floor(f / every) - Math.ceil(first / every)).padStart(6, "0")}.png`, Buffer.from(data, "base64")); done++; }
    }
    await page.close();
  }));
  console.log(`${done} pictures in ${((performance.now() - began) / 1000).toFixed(0)} s`);
  const heard = [...(scene.sounds ?? []), ...scene.events.flatMap((e) => (e.say || e.file ? [{ at: e.at, file: (e.say ?? e.file)!, volume: 1 }] : []))].filter((s) => s.at < last / 60), inputs = heard.flatMap((s) => ["-i", s.file]), mix = heard.map((s, i) => `[${i + 1}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${s.volume ?? 1},adelay=${Math.max(0, Math.round(s.at * 1000 - (first / 60) * 1000))}:all=1[a${i}]`).join(";") + (heard.length ? `;${heard.map((_, i) => `[a${i}]`).join("")}amix=inputs=${heard.length}:normalize=0,apad[a]` : "");
  const run = Bun.spawnSync(["ffmpeg", "-v", "error", "-y", "-framerate", String(60 / every), "-i", `${work}/%06d.png`, ...inputs, ...(heard.length ? ["-filter_complex", mix, "-map", "0:v", "-map", "[a]", "-c:a", "aac", "-b:a", "192k", "-shortest"] : []), "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-c:v", "libx264", "-crf", "16", "-preset", "medium", "-movflags", "+faststart", out]);
  console.log(run.exitCode ? run.stderr.toString() : `${out} ${(Bun.file(out).size / 1e6).toFixed(1)} MB`);
} finally { await Promise.all(browsers.map((b) => b.close())); await server.close(); files.stop(); rmSync(work, { recursive: true, force: true }); rmSync(fileURLToPath(new URL(`../node_modules/.vite-film-${process.pid}`, import.meta.url)), { recursive: true, force: true }); }
