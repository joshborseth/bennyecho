// The measured page. Never bundled in the app: run.ts opens it over adb and drives it through window.vt.
const files = {}, FRAME = 1000 / 30;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const mean = (l) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : 0), at = (l, p) => [...l].sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(l.length * p))] ?? 0;
for (let i = 0; i < 12; i++) { const d = document.createElement("div"); d.className = "tile"; d.style.cssText = `left:${40 + (i % 4) * 200}px;top:${180 + Math.floor(i / 4) * 150}px`; d.textContent = `Tile ${i + 1}`; ui.append(d); }
ui.insertAdjacentHTML("beforeend", `<div id="panel">Panel<br><br>Living room lights<br>Kitchen timer 04:12<br>Now playing</div>`);

const load = async (names) => { await Promise.all(names.map(async (n) => { files[n] ??= await (await fetch(n)).blob(); })); return names.map((n) => files[n].size).join(" "); };

/** One shader: gradient backdrop, the cat over it by his matte, and one of four mouth patches in place of his own mouth. */
function screen() {
  const canvas = Object.assign(document.createElement("canvas"), { width: 1280, height: 800 }); document.body.prepend(canvas);
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false });
  const shader = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(x)); return x; };
  const p = gl.createProgram();
  gl.attachShader(p, shader(gl.VERTEX_SHADER, `#version 300 es
    out vec2 v; void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); v = vec2(p.x, 1.-p.y); gl_Position = vec4(p*2.-1., 0., 1.); }`));
  gl.attachShader(p, shader(gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float; in vec2 v; out vec4 o; uniform sampler2D f; uniform float mouth;
    void main(){
      vec3 back = mix(vec3(.16,.13,.30), vec3(.86,.52,.38), v.y) + .10*(1.-distance(v, vec2(.7,.4)));
      vec2 c = vec2((v.x*1280.-440.)/800., v.y);                       // his square stands right of centre
      vec2 q = clamp(c, .001, .999);
      vec3 cat = texture(f, vec2(q.x*800./1920., q.y)).rgb;
      float a = texture(f, vec2((800.+q.x*800.)/1920., q.y)).r * step(0., c.x) * step(c.x, 1.);
      vec2 m = (q - vec2(.3, .375)) / vec2(.4, .25);                   // where his mouth is, 0..1
      vec2 e = smoothstep(vec2(0.), vec2(.12), m) * smoothstep(vec2(0.), vec2(.12), 1.-m);
      vec2 u = clamp(m, .01, .99);
      vec3 patch_ = texture(f, vec2((1600.+u.x*320.)/1920., (mouth+u.y)*.25)).rgb;
      cat = mix(cat, patch_, e.x*e.y);
      o = vec4(mix(back, cat, a), 1.);
    }`));
  gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p)); gl.useProgram(p);
  const textures = [0, 1].map((i) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, w] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, w); return t; });
  const mouth = gl.getUniformLocation(p, "mouth"), timer = gl.getExtension("EXT_disjoint_timer_query_webgl2"), info = gl.getExtension("WEBGL_debug_renderer_info"), open = [];
  const s = {
    canvas, gpuName: info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL), upload: [], gpu: [], draws: 0,
    clear() { s.upload = []; s.gpu = []; s.draws = 0; },
    put(source, i = 0) { const t = performance.now(); gl.bindTexture(gl.TEXTURE_2D, textures[i]); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source); s.upload.push(performance.now() - t); },
    draw(i = 0) {
      const q = timer && open.length < 5 ? gl.createQuery() : null; if (q) gl.beginQuery(timer.TIME_ELAPSED_EXT, q);
      gl.bindTexture(gl.TEXTURE_2D, textures[i]); gl.uniform1f(mouth, Math.floor(performance.now() / 100) % 4); gl.drawArrays(gl.TRIANGLES, 0, 3); s.draws++;
      if (q) { gl.endQuery(timer.TIME_ELAPSED_EXT); open.push(q); }
      while (open.length && gl.getQueryParameter(open[0], gl.QUERY_RESULT_AVAILABLE)) { const o = open.shift(); if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) s.gpu.push(gl.getQueryParameter(o, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(o); }
    },
    pixels() { s.draw(); const b = new Uint8Array(4), get = (x, y) => (gl.readPixels(x, 799 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, b), [...b].slice(0, 3).join(",")); return { backdrop: get(20, 400), cat: get(840, 600), mouth: get(840, 400), error: gl.getError() }; },
    close() { gl.getExtension("WEBGL_lose_context")?.loseContext(); canvas.remove(); },
  };
  return s;
}

/** The page's own ticks: a long one means something held up the whole page. */
function pulse() { let l = [], prev = 0, on = true; requestAnimationFrame(function f(t) { if (!on) return; if (prev) l.push(t - prev); prev = t; requestAnimationFrame(f); }); return { clear() { l = []; }, read() { const s = l.reduce((a, b) => a + b, 0) / 1000; return { ticks: +(l.length / s).toFixed(1), tick95: +at(l, .95).toFixed(1), tickLongest: Math.round(at(l, 1)) }; }, stop() { on = false; } }; }

async function film(name, loop) {
  const v = Object.assign(document.createElement("video"), { muted: true, loop, playsInline: true, preload: "auto", src: URL.createObjectURL(files[name]) });
  await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(Error(name + ": " + v.error?.message)); });
  return v;
}
const drop = (v) => { v.pause(); URL.revokeObjectURL(v.src); v.removeAttribute("src"); v.load(); };

/** WebCodecs input: one encoded picture per entry, cut at the access unit delimiters. */
async function pictures(name) {
  const b = new Uint8Array(await files[name].arrayBuffer()), cuts = [];
  for (let i = 0; i + 3 < b.length; i++) if (!b[i] && !b[i + 1] && b[i + 2] === 1 && (b[i + 3] & 31) === 9) cuts.push(i); // the start code before it can be 3 or 4 bytes
  return cuts.map((c, i) => { const data = b.subarray(c, cuts[i + 1] ?? b.length); let key = false; for (let j = 0; j < Math.min(data.length - 4, 4000) && !key; j++) key = !data[j] && !data[j + 1] && data[j + 2] === 1 && (data[j + 3] & 31) === 5; return { data, key }; });
}

/** Collects when each new picture was put on the screen, and what happened around every switch. */
function record() {
  const shown = [], switches = [];
  return {
    shown, switches, clear() { shown.length = 0; switches.length = 0; },
    result(rate = 30) {
      const gaps = shown.slice(1).map((s, i) => s.t - shown[i].t), s = (performance.now() - now.t0) / 1000, slow = 1500 / rate;
      return { pictures: +(shown.length / s).toFixed(1), slow: gaps.filter((g) => g > slow).length, of: gaps.length, gap95: +at(gaps, .95).toFixed(1), longest: Math.round(at(gaps, 1)) };
    },
  };
}

let now = null;
const tests = {
  /** One packed clip, looping, drawn each time a new picture arrives. */
  async clip({ name, rate = 30, ui: look = "" }) {
    document.body.className = look; const s = screen(), r = record(), v = await film(name, true); let on = true;
    v.requestVideoFrameCallback(function f(t) { if (!on) return; v.requestVideoFrameCallback(f); s.put(v); s.draw(); r.shown.push({ t }); });
    await v.play(); let q = v.getVideoPlaybackQuality();
    return { s, r, clear() { q = v.getVideoPlaybackQuality(); }, result: () => { const e = v.getVideoPlaybackQuality(); return { ...r.result(rate), dropped: e.droppedVideoFrames - q.droppedVideoFrames, decoded: e.totalVideoFrames - q.totalVideoFrames, check: s.pixels() }; }, end() { on = false; drop(v); } };
  },
  /** Two video elements taking turns. `lead`: start the next one this long before the clip ends. `cut`: switch in the middle instead. */
  async elements({ lead = 0, cut = 0 }) {
    document.body.className = ""; const s = screen(), r = record(), v = [await film("a2.mp4", false), await film("b2.mp4", false)]; let on = true, live = 0, asked = 0, ready = [true, true], notReady = 0, prep = [];
    const rewind = async (i) => { ready[i] = false; const t = performance.now(); v[i].pause(); await new Promise((ok) => { v[i].onseeked = ok; v[i].currentTime = 0; }); ready[i] = true; prep.push(performance.now() - t); };
    const go = () => { const next = 1 - live; if (asked || !on) return; if (!ready[next]) notReady++; asked = performance.now(); v[next].play().catch(() => {}); };
    v.forEach((x, i) => {
      x.requestVideoFrameCallback(function f(t, m) {
        if (!on) return; x.requestVideoFrameCallback(f);
        if (i !== live) { if (!asked || x.paused) return; const old = live; r.switches.push({ asked, first: t, freeze: t - (r.shown.at(-1)?.t ?? t), start: m.mediaTime }); live = i; asked = 0; rewind(old); r.count = 0; }
        s.put(x); s.draw(); r.shown.push({ t, first: r.count++ < 6 });
        if (!cut && m.mediaTime >= x.duration - lead / 1000 - .05) go();
      });
      x.onended = () => { if (i === live) go(); };
    });
    const timer = cut ? setInterval(go, cut) : 0; await v[0].play();
    return { s, r, clear() { prep.length = 0; notReady = 0; }, result: () => ({ ...r.result(), ...turns(r), rewindMs: Math.round(mean(prep)), notReady, dropped: v.map((x) => x.getVideoPlaybackQuality().droppedVideoFrames).join("+") }), end() { on = false; clearInterval(timer); v.forEach(drop); } };
  },
  /** One WebCodecs decoder fed from one queue; a switch is only a different next picture in it. */
  async codecs({ cut = 0, ahead = 3, ui: look = "" }) {
    document.body.className = look; const s = screen(), r = record(), clips = [await pictures("a2.h264"), await pictures("b2.h264")], errors = [], ready = [], base = { codec: "avc1.640028", codedWidth: 1920, codedHeight: 800, optimizeForLatency: true };
    const supported = {}; for (const h of ["prefer-hardware", "prefer-software"]) supported[h] = (await VideoDecoder.isConfigSupported({ ...base, hardwareAcceleration: h })).supported;
    let on = true, clip = 0, i = 0, serial = 0, turn = 0, asked = 0, due = 0, empty = 0, waiting = 0; const about = new Map();
    const d = new VideoDecoder({ output(f) { const a = about.get(f.timestamp); about.delete(f.timestamp); waiting--; if (!on || a.turn < turn) f.close(); else ready.push({ f, ...a }); feed(); }, error: (e) => errors.push(String(e)) });
    d.configure({ ...base, hardwareAcceleration: "prefer-hardware" });
    function feed() {
      while (on && !errors.length && d.state === "configured" && waiting + ready.length < ahead) {
        if (i >= clips[clip].length) { clip = 1 - clip; i = 0; }
        const c = clips[clip][i], timestamp = Math.round(serial++ * 1e6 / 30); about.set(timestamp, { turn, starts: i === 0 }); i++; waiting++;
        d.decode(new EncodedVideoChunk({ type: c.key ? "key" : "delta", timestamp, data: c.data }));
      }
    }
    const go = () => { asked = performance.now(); turn++; clip = 1 - clip; i = 0; for (const x of ready.splice(0)) x.f.close(); feed(); };
    requestAnimationFrame(function f(t) {
      if (!on) return; requestAnimationFrame(f); if (t < due - 4) return;
      const x = ready.shift(); if (!x) { if (due) empty++; return; }
      if (x.starts && r.shown.length) r.switches.push({ asked: asked || t, first: t, freeze: t - r.shown.at(-1).t }), asked = 0, r.count = 0;
      s.put(x.f); x.f.close(); s.draw(); r.shown.push({ t, first: r.count++ < 6 }); due = Math.max(due + FRAME, t + FRAME / 2); feed();
    });
    feed(); const timer = cut ? setInterval(go, cut) : 0;
    return { s, r, clear() { empty = 0; }, result: () => ({ ...r.result(), ...turns(r), ranDry: empty, supported, errors }), end() { on = false; clearInterval(timer); ready.forEach((x) => x.f.close()); try { d.close(); } catch {} } };
  },
  /** How fast the decoder is with nothing to wait for. */
  async flatout() {
    document.body.className = ""; const clip = await pictures("a30.h264"); let out = 0, i = 0; const errors = [], d = new VideoDecoder({ output(f) { out++; f.close(); }, error: (e) => errors.push(String(e)) });
    d.configure({ codec: "avc1.640028", codedWidth: 1920, codedHeight: 800, hardwareAcceleration: "prefer-hardware" }); let on = true, t0 = performance.now();
    (async () => { while (on && !errors.length) { while (d.decodeQueueSize < 6) { const c = clip[i % clip.length]; d.decode(new EncodedVideoChunk({ type: c.key ? "key" : "delta", timestamp: i++ * 33333, data: c.data })); } await wait(1); } })();
    return { clear() { out = 0; t0 = performance.now(); }, result: () => ({ decodedPerSecond: Math.round(out / ((performance.now() - t0) / 1000)), errors }), end() { on = false; try { d.close(); } catch {} } };
  },
};
/** freeze: how long the last picture of the old clip stood still. answer: from asking for the switch to seeing the new clip. after: worst gap in the five pictures that follow. */
function turns(r) {
  const f = r.switches.map((x) => x.freeze), a = r.switches.map((x) => x.first - x.asked), after = r.shown.slice(1).flatMap((x, i) => (x.first && !r.switches.some((w) => w.first === x.t) ? [x.t - r.shown[i].t] : []));
  return { switches: f.length, freeze: f.map(Math.round).join(" "), freezeMean: Math.round(mean(f)), answerMean: Math.round(mean(a)), answerWorst: Math.round(at(a, 1)), afterWorst: Math.round(at(after, 1)) };
}
window.vt = {
  load,
  async start(name, options) { now = await tests[name](options); now.pulse = pulse(); return now.s?.gpuName ?? ""; },
  begin() { now.r?.clear(); now.s?.clear(); now.clear(); now.pulse.clear(); now.t0 = performance.now(); return 1; },
  /** The numbers so far. stop() tidies up. */
  peek() {
    const s = now.s, cost = s && { uploadMs: +mean(s.upload).toFixed(2), upload95: +at(s.upload, .95).toFixed(1), gpuMs: s.gpu.length ? +mean(s.gpu).toFixed(2) : null };
    return { ...now.result(), ...cost, ...now.pulse.read() };
  },
  stop() { if (!now) return; now.pulse.stop(); now.end(); now.s?.close(); document.body.className = ""; now = null; },
};
