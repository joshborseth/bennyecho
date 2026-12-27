/** Draws Benny: takes the next picture of his clips, cuts him out with his outline, and puts him where he is walking. */
import type { Mood } from "../../../../packages/protocol/src/index";
import { loadClips, Reel } from "./film";
import type { Benny, BennyOptions } from "./index";
import { FLOOR, Roamer, type Room, sizeAt, type Spot, type Step } from "./roam";

const VERTEX = `#version 300 es
in vec2 a; out vec2 u; void main() { u = vec2(a.x * .5 + .5, .5 - a.y * .5); gl_Position = vec4(a, 0, 1); }`;
/** Left half: colour. Right half: his outline. `old` is the picture before a cut, which fades out. */
const FRAGMENT = `#version 300 es
precision mediump float; in vec2 u; out vec4 c; uniform sampler2D now, old; uniform float fade, night;
vec4 cat(sampler2D t) { vec2 p = vec2(clamp(u.x, .001, .999) * .5, u.y); float a = smoothstep(.02, .97, texture(t, p + vec2(.5, 0.)).g); return vec4(texture(t, p).rgb * a, a); }
void main() { vec4 q = cat(now); if (fade < 1.) q = mix(cat(old), q, fade); c = vec4(q.rgb * mix(vec3(1.), vec3(.50, .52, .62), night), q.a); }`;
const FADE = 170, START: Spot = { x: 900, y: 770, s: sizeAt(770) };

export async function openCat(canvas: HTMLCanvasElement, { still = false, beforeFrame }: BennyOptions): Promise<Benny> {
  const film = "VideoDecoder" in window ? await loadClips("./benny/") : null, gl = film && canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
  let mood: Mood = "idle", night = 0, fps = 0, spot = START, room: Room = FLOOR;
  const loop = (draw: (t: number) => void) => { let last = 0; const f = (t: number) => { const dt = Math.min(0.05, Math.max(0.001, (t - last) / 1000)); last = t; fps += (1 / dt - fps) * 0.05; beforeFrame?.(dt); draw(t); requestAnimationFrame(f); }; requestAnimationFrame(f); };
  if (!film || !gl) {
    // His clips are not in this folder: the screen works without him.
    canvas.hidden = true;
    if (!still) loop(() => {});
    return { get mood() { return mood; }, get fps() { return fps; }, setMood(m) { mood = m; }, setPurring() {}, setNight() {}, setRoom() {}, at: () => false, stir() {} };
  }
  const { info, chunks } = film, size = info.size;
  canvas.width = canvas.height = size;
  Object.assign(canvas.style, { width: `${size}px`, height: `${size}px`, transformOrigin: "0 0" });

  const program = gl.createProgram()!;
  for (const [kind, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, "a");
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const place = Object.fromEntries(["now", "old", "fade", "night"].map((n) => [n, gl.getUniformLocation(program, n)])), textures = [0, 1].map(() => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  });
  gl.viewport(0, 0, size, size);

  const query = new URLSearchParams(location.search), roamer = new Roamer(info.clips, info.unit, still || query.has("here") ? START : { x: 1560, y: 770, s: sizeAt(770) });
  let live = 0, shownTurn = 0, cutAt = -1e9, due = 0, drawn = false;
  const reel = new Reel<Step>(chunks, info, () => roamer.next());
  // He comes in from the right, so the first thing he does is walk to you.
  if (!still && !query.has("here")) { roamer.travel(START); reel.cut(); }

  const put = () => {
    const k = (innerWidth || 1280) / 1280, s = spot.s * k;
    canvas.style.transform = `translate3d(${(spot.x * k - info.feet[0] * s).toFixed(2)}px, ${(spot.y * k - info.feet[1] * s).toFixed(2)}px, 0) scale(${s.toFixed(4)})`;
  };
  const draw = (t: number) => {
    reel.feed();
    const fading = t - cutAt < FADE;
    if (t >= due - 4 && reel.ready.length) {
      const p = reel.ready.shift()!;
      if (p.turn !== shownTurn) { shownTurn = p.turn; if (drawn) { live = 1 - live; cutAt = t; } }
      gl.bindTexture(gl.TEXTURE_2D, textures[live]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, p.frame);
      p.frame.close();
      drawn = true;
      spot = p.clip.place(p.index);
      put();
      due = Math.max(due + 1000 / info.fps, t + 500 / info.fps);
    } else if (!fading || !drawn) return;
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, textures[1 - live]);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, textures[live]);
    gl.uniform1i(place.now, 0);
    gl.uniform1i(place.old, 1);
    gl.uniform1f(place.fade, Math.min(1, (t - cutAt + 34) / FADE));
    gl.uniform1f(place.night, night);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  if (still) await new Promise<void>((done) => { const once = (t: number) => { draw(t); if (drawn) done(); else requestAnimationFrame(once); }; requestAnimationFrame(once); });
  else loop(draw);

  /** Something changed: do the new thing now if he is sitting or lying, or at the next step if he is walking. */
  const react = () => { if (roamer.cuttable) reel.cut(); else roamer.halt(); };
  return {
    get mood() { return mood; }, get fps() { return fps; },
    setMood(next) {
      if (next === mood) return;
      const was = mood;
      mood = roamer.mood = next;
      if (still || (next === "idle" && was === "sleepy")) return;
      if (next !== "sleepy") react();
    },
    setPurring() {},
    setNight(k) { night = k; },
    setRoom(next) {
      if (JSON.stringify(next) === JSON.stringify(room)) return;
      room = roamer.room = next;
      if (!still && !roamer.allowed(roamer.spot) && roamer.cuttable) reel.cut();
    },
    at(x, y) {
      const k = (innerWidth || 1280) / 1280, dx = (x / k - spot.x) / (165 * spot.s), dy = (y / k - (spot.y - 215 * spot.s)) / (255 * spot.s);
      return dx * dx + dy * dy < 1;
    },
    stir() { if (roamer.pose === "lie" && mood !== "sleepy") reel.cut(); },
  };
}
