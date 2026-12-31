// Measures Benny while he is on the screen: bun scripts/measure.ts <adb serial> [seconds] [--why] [--shot file.png]
// Started by `echo.sh measure`. It reads and counts, and reloads the page at the end so that nothing it changed stays.
const app = "com.benny.os";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const round = (n: number, digits = 0) => +n.toFixed(digits);

type Snapshot = { up: number; busy: number; processes: Map<string, [string, number]>; threads: Map<string, [string, number]>; free: number };

/** The Echo over adb, and the page inside the app over the WebView's own debugging port. */
export async function connect(serial: string) {
  const adb = async (...args: string[]) => (await new Response(Bun.spawn(["adb", "-s", serial, ...args], { stderr: "ignore" }).stdout).text()).trim();
  const shell = (command: string) => adb("shell", command);
  const pid = await shell(`pidof ${app}`);
  if (!pid) throw Error("Benny is not running");
  const page = (await shell(`dumpsys activity services ${app}`)).match(/app=ProcessRecord\{\S+ (\d+):com\.android\.webview:sandboxed/)?.[1] ?? "";
  const port = await adb("forward", "tcp:0", `localabstract:webview_devtools_remote_${pid}`);
  const pages = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
  const socket = new WebSocket(pages.find((p) => p.type === "page")!.webSocketDebuggerUrl);
  await new Promise((r) => (socket.onopen = r));

  let id = 0;
  const waiting = new Map<number, (reply: any) => void>(), listeners: ((method: string, params: any) => void)[] = [];
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(String(data));
    if (m.id) waiting.get(m.id)?.(m), waiting.delete(m.id);
    else for (const l of listeners) l(m.method, m.params);
  };
  const send = (method: string, params = {}) => new Promise<any>((r) => { waiting.set(++id, r); socket.send(JSON.stringify({ id, method, params })); });
  const js = async (expression: string) => {
    const { result } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result?.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result?.result?.value;
  };

  /** Processor time used so far, by every process and by every thread of Benny's two processes. */
  const snapshot = async (): Promise<Snapshot> => {
    const [head, stats, threads] = (await shell(`cat /proc/uptime; head -1 /proc/stat; grep MemAvailable /proc/meminfo; echo ==; cat /proc/[0-9]*/stat 2>/dev/null; echo ==; cat /proc/${pid}/task/*/stat ${page && `/proc/${page}/task/*/stat`} 2>/dev/null`)).split(/^==$/m);
    const read = (text: string) => new Map(text.trim().split("\n").flatMap((l) => { const m = l.match(/^(\d+) \((.*)\) \S (.*)$/), f = m?.[3].split(" "); return m && f ? [[m[1], [m[2], +f[10] + +f[11]]] as [string, [string, number]]] : []; }));
    const [up, cpu, free] = head.trim().split("\n"), c = cpu.trim().split(/\s+/).slice(1).map(Number);
    return { up: parseFloat(up), busy: c.slice(0, 8).reduce((a, b) => a + b, 0) - c[3] - c[4], processes: read(stats), threads: read(threads), free: +free.match(/\d+/)![0] / 1024 };
  };
  const names = new Map((await shell("ps -A -o PID,NAME")).split("\n").map((l) => l.trim().split(/\s+/) as [string, string]));
  const label = (p: string, fallback: string) => (p === pid ? "app" : p === page ? "page" : (names.get(p) ?? fallback));
  /** Percent of one core between two snapshots. Clock ticks are 1/100 s, so ticks per second is percent. */
  const processor = (a: Snapshot, b: Snapshot) => {
    const time = b.up - a.up, use = (k: "processes" | "threads") => [...b[k]].map(([p, [n, t]]) => ({ p, name: n, use: (t - (a[k].get(p)?.[1] ?? 0)) / time })).sort((x, y) => y.use - x.use);
    const processes = use("processes"), of = (p: string) => round(processes.find((x) => x.p === p)?.use ?? 0);
    return {
      app: of(pid), page: of(page), everything: round((b.busy - a.busy) / time),
      busiest: processes.slice(0, 7).map((x) => `${label(x.p, x.name)} ${round(x.use)}`).join(", "),
      threads: use("threads").slice(0, 8).map((x) => `${x.name} ${round(x.use)}`).join(", "),
    };
  };
  /** Proportional memory in MB, graphics memory included. */
  const memory = async () => {
    const one = async (p: string) => (p ? round(+((await shell(`dumpsys meminfo ${p}`)).match(/TOTAL(?: PSS)?:?\s+(\d+)/)?.[1] ?? 0) / 1024) : 0);
    const [a, b] = await Promise.all([one(pid), one(page)]);
    return { app: a, page: b, both: a + b };
  };
  const frames = async () => +((await shell(`dumpsys gfxinfo ${app}`)).match(/Total frames rendered: (\d+)/)?.[1] ?? 0);
  const close = async () => { socket.close(); await adb("forward", "--remove", `tcp:${port}`); };
  return { adb, shell, js, send, on: (l: (method: string, params: any) => void) => listeners.push(l), snapshot, processor, memory, frames, close, pid, page };
}

/** Runs in the page: times every drawn frame, the JavaScript in it and, where the driver can tell, the graphics chip. */
const probe = `(() => {
  const canvas = document.querySelector("canvas#benny") ?? document.querySelector("canvas"), gl = canvas.getContext("webgl2"), raf = window.requestAnimationFrame.bind(window);
  const timer = gl.getExtension("EXT_disjoint_timer_query_webgl2"), info = gl.getExtension("WEBGL_debug_renderer_info");
  let drew = false, times = [], script = [], gpu = [], open = [], ticks = 0;
  for (const k of ["drawArrays", "drawElements"]) { const f = gl[k].bind(gl); gl[k] = (...a) => { drew = true; f(...a); }; }
  window.requestAnimationFrame = (f) => raf((t) => {
    const q = timer && open.length < 6 ? gl.createQuery() : null, t0 = performance.now();
    drew = false; if (q) gl.beginQuery(timer.TIME_ELAPSED_EXT, q);
    try { f(t); } finally { if (q) gl.endQuery(timer.TIME_ELAPSED_EXT); }
    ticks++; if (drew) { times.push(t); script.push(performance.now() - t0); if (q) open.push(q); } else if (q) gl.deleteQuery(q);
    while (open.length && gl.getQueryParameter(open[0], gl.QUERY_RESULT_AVAILABLE)) { const o = open.shift(); if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) gpu.push(gl.getQueryParameter(o, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(o); }
  });
  const at = (l, p) => { const s = [...l].sort((a, b) => a - b); return s.length ? +s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(1) : null; }, mean = (l) => l.length ? +(l.reduce((a, b) => a + b, 0) / l.length).toFixed(2) : null;
  const full = [canvas.width, canvas.height], update = life.update;
  window.bennyProbe = {
    start() { times = []; script = []; gpu = []; ticks = 0; this.t = performance.now(); },
    stop(target) {
      const s = (performance.now() - this.t) / 1000, gaps = times.slice(1).map((t, i) => t - times[i]);
      return { fps: +(times.length / s).toFixed(1), ticks: +(ticks / s).toFixed(1), target, slow: gaps.filter((g) => g > 1500 / target).length, frames: times.length, over50: gaps.filter((g) => g > 50).length, median: at(gaps, .5), p95: at(gaps, .95), longest: at(gaps, 1), script: mean(script), script95: at(script, .95), gpu: mean(gpu), gpu95: at(gpu, .95), own: benny.fps, mood: benny.mood };
    },
    size(k) { canvas.width = full[0] * k; canvas.height = full[1] * k; },
    /** "talking": he keeps saying a sentence, without sound, so his face and paws act as they do in an answer. */
    mood(m) { clearInterval(this.mouth); speaker.stop(); life.update = m ? () => {} : update; if (m === "talking") { benny.setMood(m); const talk = () => { if (!speaker.speaking) speaker.say("measure", "It is three degrees and snowing outside, so take the big coat.", false, null); }; talk(); this.mouth = setInterval(talk, 200); } else if (m) benny.setMood(m); },
    /** Nothing but an empty WebGL picture and the page around it: what the WebView itself costs. */
    empty() { window.requestAnimationFrame = () => 0; let n = 0; times = []; const c = (t) => { if (!this.off) raf(c); gl.clearColor(n++ % 2 / 50, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); times.push(t); ticks++; }; raf(c); },
  };
  return { gpu: info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL), timer: !!timer, canvas: full, page: [innerWidth, innerHeight] };
})()`;

if (import.meta.main) {
  const args = process.argv.slice(2), why = args.includes("--why"), shot = args.includes("--shot") ? args[args.indexOf("--shot") + 1] : "";
  const [serial, seconds = "15"] = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--shot");
  const echo = await connect(serial);
  await echo.js(`(async () => { for (let i = 0; i < 200 && document.body?.dataset.ready !== "1"; i++) await new Promise((r) => setTimeout(r, 100)); })()`);
  await sleep(2000);
  if (shot) await Bun.write(shot, await new Response(Bun.spawn(["adb", "-s", serial, "exec-out", "screencap", "-p"]).stdout).arrayBuffer());
  const about = await echo.js(probe);
  console.log(`${about.gpu}, canvas ${about.canvas.join("x")}, page ${about.page.join("x")}, timing of the graphics chip ${about.timer ? "works" : "is not available"}`);

  async function run(title: string, target: number, time: number, withMemory = true) {
    await sleep(1500);
    await echo.js("bennyProbe.start()");
    const [a, f0] = await Promise.all([echo.snapshot(), echo.frames()]);
    await sleep(time * 1000);
    const [b, f1] = await Promise.all([echo.snapshot(), echo.frames()]);
    const r = await echo.js(`bennyProbe.stop(${target})`), p = echo.processor(a, b), m = withMemory ? await echo.memory() : null;
    console.log(`\n== ${title} (${round(b.up - a.up)} s)`);
    console.log(`frames:     ${r.fps} a second (his own count ${r.own}, Android ${round((f1 - f0) / (b.up - a.up), 1)}, page ticks ${r.ticks}); aim ${target}`);
    console.log(`slow:       ${r.slow} of ${r.frames} took over ${round(1500 / target)} ms, ${r.over50} over 50 ms; middle ${r.median}, 95% within ${r.p95}, longest ${r.longest} ms`);
    console.log(`per frame:  JavaScript ${r.script} ms (95% within ${r.script95}); graphics chip ${r.gpu === null ? "unknown" : `${r.gpu} ms (95% within ${r.gpu95})`}`);
    console.log(`processor:  app ${p.app}% + page ${p.page}% = ${p.app + p.page}% of one core; everything on the Echo ${p.everything}% of 800%`);
    console.log(`  busiest:  ${p.busiest}\n  threads:  ${p.threads}`);
    if (m) console.log(`memory:     app ${m.app} + page ${m.page} = ${m.both} MB; ${round(b.free)} MB left on the Echo`);
  }

  await echo.js(`bennyProbe.mood("idle")`);
  // Memory is read once, after talking: on some WebViews asking for it ends the page's process.
  await run("idle", 60, +seconds, false);
  await echo.js(`bennyProbe.mood("talking")`);
  await run("talking", 60, +seconds);
  if (why) {
    for (const k of [0.5, 0.25]) { await echo.js(`bennyProbe.size(${k})`); await run(`talking, drawn at ${1280 * k}x${800 * k}: faster means the graphics chip is the limit`, 60, 7, false); }
    await echo.js(`bennyProbe.size(1); bennyProbe.mood("idle"); bennyProbe.empty()`);
    await run("no Benny, an empty WebGL picture: the cost of the WebView itself", 60, 7, false);
  }
  await Promise.race([echo.js("setTimeout(() => location.reload(), 50); 1"), sleep(2000)]);
  await echo.close();
  process.exit(0);
}
