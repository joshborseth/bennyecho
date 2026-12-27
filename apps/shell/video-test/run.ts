// Video playback tests in the WebView of the running app: bun video-test/run.ts <adb serial> [steady|ui|codecs|switch ...] [--shot folder]
// Opens test.html over adb in place of Benny's page. The app itself contains none of this; closing the app undoes it.
import { connect } from "../scripts/measure.ts";

const args = process.argv.slice(2), shots = args.includes("--shot") ? args[args.indexOf("--shot") + 1] : "", clips = process.env.CLIPS ?? `${import.meta.dir}/clips`;
const [serial, ...groups] = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--shot");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Test = { title: string; test: string; options?: object; seconds: number; memory?: boolean; codecs?: boolean; shot?: string };
const all: Record<string, Test[]> = {
  steady: [
    { title: "H.264, 30 a second", test: "clip", options: { name: "a30.mp4" }, seconds: 9, memory: true, codecs: true, shot: "clip" },
    { title: "H.264, 24 a second", test: "clip", options: { name: "a24.mp4", rate: 24 }, seconds: 6 },
    { title: "VP9, 30 a second", test: "clip", options: { name: "a30vp9.webm" }, seconds: 6 },
    { title: "HEVC, 30 a second", test: "clip", options: { name: "a30hevc.mp4" }, seconds: 6 },
  ],
  ui: [
    { title: "H.264 + 12 see-through tiles, nothing moving", test: "clip", options: { name: "a30.mp4", ui: "tiles still" }, seconds: 7 },
    { title: "H.264 + 12 tiles + sliding panel", test: "clip", options: { name: "a30.mp4", ui: "tiles" }, seconds: 7, shot: "tiles" },
    { title: "H.264 + tiles still, with backdrop blur", test: "clip", options: { name: "a30.mp4", ui: "blur still" }, seconds: 7 },
    { title: "H.264 + tiles + sliding panel, with backdrop blur", test: "clip", options: { name: "a30.mp4", ui: "blur" }, seconds: 7, shot: "blur" },
  ],
  codecs: [
    { title: "WebCodecs, one queue, at the end of the clip", test: "codecs", options: {}, seconds: 10, memory: true, codecs: true },
    { title: "WebCodecs, one queue, cut in the middle", test: "codecs", options: { cut: 1300 }, seconds: 10 },
    { title: "WebCodecs + 12 tiles + sliding panel", test: "codecs", options: { ui: "tiles" }, seconds: 7, shot: "codecs" },
    { title: "WebCodecs, as fast as it can", test: "flatout", seconds: 3 },
  ],
  switch: [
    { title: "two <video>, next started when the clip ends", test: "elements", options: {}, seconds: 10, memory: true, codecs: true },
    { title: "two <video>, next started 100 ms early", test: "elements", options: { lead: 100 }, seconds: 10 },
    { title: "two <video>, cut in the middle", test: "elements", options: { cut: 1300 }, seconds: 10 },
  ],
};

const server = Bun.serve({ hostname: "127.0.0.1", port: 5998, async fetch(r) {
  const name = new URL(r.url).pathname.slice(1), file = Bun.file(`${name.startsWith("test.") ? import.meta.dir : clips}/${name}`);
  return (await file.exists()) ? new Response(file) : new Response("", { status: 404 });
} });
const echo = await connect(serial), decoders = new Map<string, string>();
echo.on((method, params) => {
  if (method === "Media.playerPropertiesChanged") for (const { name, value } of params.properties) if (/^kVideoDecoderName$|^kIsPlatformVideoDecoder$/.test(name)) decoders.set(`${params.playerId} ${name}`, value);
  if (method === "Media.playerErrorsRaised") console.log("  media error", JSON.stringify(params.errors).slice(0, 300));
});
await echo.adb("reverse", "tcp:5998", "tcp:5998");
await echo.adb("logcat", "-c");
await echo.send("Page.navigate", { url: "http://127.0.0.1:5998/test.html" });
for (let i = 0; i < 50 && (await echo.js("typeof vt").catch(() => "")) !== "object"; i++) await sleep(100);
await echo.send("Media.enable");
const picked = (groups.length ? groups : Object.keys(all)).flatMap((g) => all[g] ?? []);
const names = [...new Set(picked.flatMap((t) => (t.test === "clip" ? [(t.options as { name: string }).name] : t.test === "elements" ? ["a2.mp4", "b2.mp4"] : t.test === "codecs" ? ["a2.h264", "b2.h264"] : ["a30.h264"])))];
await echo.js(`vt.load(${JSON.stringify(names)}).then(String)`);

for (const t of picked) {
  decoders.clear();
  try {
    const gpu = await echo.js(`vt.start(${JSON.stringify(t.test)}, ${JSON.stringify(t.options ?? {})})`);
    if (t === picked[0]) console.log(`graphics: ${gpu}`);
    await sleep(1300); await echo.js("vt.begin()");
    const a = await echo.snapshot(); await sleep(t.seconds * 1000); const b = await echo.snapshot(), out = await echo.js("vt.peek()");
    const p = echo.processor(a, b);
    console.log(`\n== ${t.title}\n  ${JSON.stringify(out).replace(/[{}"]/g, "").replace(/,(?=\w+:)/g, ", ")}`);
    console.log(`  processor: app ${p.app}% + page ${p.page}% of one core, everything ${p.everything}% of 800% | ${p.busiest}\n  threads: ${p.threads}`);
    if (t.memory) { const m = await echo.memory(); console.log(`  memory: app ${m.app} + page ${m.page} = ${m.both} MB, ${Math.round(b.free)} MB left on the Echo`); }
    if (t.codecs) console.log("  codecs held: " + (await echo.shell("dumpsys media.resource_manager")).split("\n").filter((l) => /Name|codec/i.test(l)).map((l) => l.trim()).slice(0, 8).join(" ; "));
    if (t.shot && shots) await Bun.write(`${shots}/${t.shot}-${serial.replace(/[:-].*/, "")}.png`, await new Response(Bun.spawn(["adb", "-s", serial, "exec-out", "screencap", "-p"]).stdout).arrayBuffer());
    if (decoders.size) console.log("  decoder: " + [...new Set([...decoders].map(([k, v]) => k.split(" ")[1].replace(/^k/, "") + "=" + v))].join(", "));
  } catch (e) { console.log(`\n== ${t.title}\n  FAILED: ${e}`); }
  await echo.js("vt.stop()").catch(() => 0);
}
console.log("\ncodecs in the log: " + [...new Set((await echo.adb("logcat", "-d")).match(/\b(OMX|c2)\.[\w.]+(decoder|DECODER)[\w.]*/g) ?? [])].join(", "));
await echo.adb("reverse", "--remove", "tcp:5998"); await echo.close(); server.stop(true); process.exit(0);
