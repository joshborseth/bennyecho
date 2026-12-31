/**
 * How long the page takes for one picture, sitting and talking, with the processor slowed six times to stand in for the Echo.
 * Usage: bun scripts/speed.ts [profile]. With "profile" it also lists where the time goes while he talks.
 */
import { chromium } from "playwright-core";
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const cache = `${homedir()}/.cache/ms-playwright`, exe = `${cache}/${readdirSync(cache).find((d) => d.startsWith("chromium_headless_shell"))}/chrome-headless-shell-linux64/chrome-headless-shell`;
const s = await createServer({ root: fileURLToPath(new URL("..", import.meta.url)), logLevel: "error", server: { host: "127.0.0.1", port: 5461, hmr: false } }); await s.listen();
const b = await chromium.launch({ executablePath: exe, args: ["--use-gl=angle", "--use-angle=gl-egl", "--ignore-gpu-blocklist"] });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } }); p.on("pageerror", (e) => console.log(e.stack));
await p.addInitScript(() => { const raf = requestAnimationFrame.bind(window), g = window as any; g.cost = []; window.requestAnimationFrame = (f) => raf((t) => { const a = performance.now(); f(t); g.cost.push(performance.now() - a); }); });
const cdp = await p.context().newCDPSession(p); await p.goto(`${s.resolvedUrls!.local[0]}?here`); await p.waitForSelector("body[data-ready]", { state: "attached" });
for (const rate of [6]) for (const [name, run] of [["sitting", ""], ["talking", "for(let i=0;i<3;i++) speaker.say('t','It is three degrees and snowing in Vancouver, so take the big coat.',i===2,null)"]] as const) {
  await cdp.send("Emulation.setCPUThrottlingRate", { rate }); await p.evaluate((r) => { if (r) (0, eval)(r); }, run); await p.waitForTimeout(1200); await p.evaluate(() => { (window as any).cost = []; }); await p.waitForTimeout(3500);
  const c = (await p.evaluate(() => (window as any).cost as number[])).sort((x, y) => x - y); console.log(`slowed ${rate}x`, name.padEnd(8), `${(c.length / 3.5).toFixed(0)} fps`, `middle ${c[c.length >> 1]?.toFixed(1)} ms`, `worst 1% ${c[Math.floor(c.length * 0.99)]?.toFixed(1)} ms`);
}
if (process.argv[2]) { await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 }); await p.evaluate("speaker.say('t','It is three degrees and snowing in Vancouver, so take the big coat.',true,null)"); await cdp.send("Profiler.enable"); await cdp.send("Profiler.start"); await p.waitForTimeout(3000); const { profile } = await cdp.send("Profiler.stop") as any, self = new Map<string, number>(), dt = profile.timeDeltas, ids = new Map(profile.nodes.map((n: any) => [n.id, `${n.callFrame.functionName} ${n.callFrame.url.split("/").pop()}:${n.callFrame.lineNumber + 1}`])); profile.samples.forEach((id: number, i: number) => { const n = ids.get(id) as string; self.set(n, (self.get(n) ?? 0) + dt[i]); }); for (const [n, t] of [...self].sort((x, y) => y[1] - x[1]).slice(0, 16)) console.log((t / 1000 / 180).toFixed(3), "ms", n); }
await b.close(); await s.close(); process.exit(0);
