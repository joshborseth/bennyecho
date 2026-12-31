/**
 * His other drawings: half up, lying, just awake, curled up asleep, turned to the side, walking, stretching.
 * Each is one drawing on a mesh that breathes and moves, and that can bend into the shape of the pose before or after it (see studio/puppet/keys.py).
 */
import { type Affine, type Bend, EACH, ox, oy, RAD, turn, weigh } from "./bend";
import { Fur } from "./fur";
import { type GoldInfo, type Place, squeeze, swing, toStage, type Toward } from "./gold";
import { Mesh, type Pack, type Painter, type Picture } from "./paint";
import { clamp, smooth } from "./spring";

/** Breathing and the like, as numbers the poses share. `phase` and `go`: where he is in a step, and how much he walks. */
export interface Motion { bend: Bend; time: number; phase: number; go: number; stretch: number }
const bell = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) => Math.exp(-(((x - cx) / rx) ** 2) - ((y - cy) / ry) ** 2);

/** Moves a point of the drawing (x, y); the answer is in `dx`, `dy`. */
type Move = (x: number, y: number, m: Motion) => void;
let dx = 0, dy = 0;
const done = (x: number, y: number, X: number, Y: number) => { dx = X - x; dy = Y - y; };

// WALKING. A leg: how far its paw is forward, how high, how much it is tipped; phase 0 = the paw comes down in front.
const STRIDE = 54, STANCE = 0.62;
let fw = 0, up = 0, tip = 0;
const step = (phase: number) => {
  const p = ((phase % 1) + 1) % 1;
  if (p < STANCE) { const u = p / STANCE; fw = 1 - 2 * u; up = 0; tip = -0.9 * smooth(0.8, 1, u); return; }
  const u = (p - STANCE) / (1 - STANCE); fw = -1 + 2 * u * u * (3 - 2 * u); up = Math.sin(Math.PI * u) * (1 - 0.25 * u); tip = -0.9 * (1 - smooth(0, 0.55, u)) + 0.45 * Math.sin(Math.PI * clamp((u - 0.45) / 0.55));
};
/** How far he gets in one full step, in pixels of the drawing. */
export const PACE = (2 * STRIDE) / STANCE;
const leg = (x: number, y: number, ex: number, ey: number, hind: boolean, phase: number, go: number, w: number) => {
  if (w <= 0) { dx = x; dy = y; return; }
  step(phase); const y0 = hind ? 350 : 342, ya = hind ? 441 : 447, ax = (hind ? 152 : 430) + (hind ? 6 : 10), u = clamp((ey - y0) / (ya - y0)), s = 0.45 * u + 0.55 * u * u * (3 - 2 * u);
  turn(x, y, ax, ya, -tip * go * 0.62 * smooth(ya - 10, ya + 6, ey) * w * smooth(85, 42, Math.hypot(ex - ax, ey - ya)));
  const bow = Math.sin(Math.PI * u) * up * go * (hind ? -13 : 9);
  dx = ox + w * (fw * STRIDE * go * s + bow); dy = oy - w * s * up * go * (hind ? 20 : 24) - w * s * 2.5 * go * Math.abs(fw);
};
const whole = (x: number, y: number, ex: number, ey: number, m: Motion) => {
  const p = m.bend.p, c = m.phase * 2 * Math.PI, go = m.go, above = smooth(440, 340, ey);
  turn(x, y, 300, 300, 0.9 * Math.sin(2 * c) * go * RAD * above); x = ox; y = oy + 3.2 * Math.cos(2 * c + 0.6) * go * above - p.breath * 2.2 * Math.exp(-(((ex - 290) / 110) ** 2)) * above;
  const h = smooth(330, 430, ex) * smooth(330, 235, ey);
  turn(x, y, 420, 240, (-p.pitch * 0.55 + 1.6 * Math.sin(2 * c - 1) * go) * RAD * h); x = ox; y = oy + 1.6 * Math.cos(2 * c + 0.2) * go * h;
  const f = bell(ex, ey, 470, 290, 70, 60); x += f * 3.5 * Math.sin(2 * c - 2) * go; y += f * 2 * Math.cos(2 * c - 1.6) * go;
  turn(x, y, 452, 95, -p.earL * 13 * RAD * smooth(44, 8, Math.hypot(ex - 445, ey - 62))); turn(ox, oy, 520, 80, p.earR * 13 * RAD * smooth(44, 8, Math.hypot(ex - 535, ey - 58)));
  dx = ox; dy = oy;
};
const far = (hind: boolean, off: number): Move => (x, y, m) => {
  leg(x, y, x, y, hind, m.phase + (hind ? 0.5 : 0.75), m.go, 1); const X = dx, Y = dy;
  whole(X + off, Y - 7, x + off, y - 7, m); done(x + off, y - 7, dx, dy);
};

const MOVES: Record<string, Move> = {
  half: (x, y, m) => { const b = m.bend.p.breath; done(x, y, x + 2 * b * bell(x, y, 420, 370, 45, 60), y - 1.5 * b * bell(x, y, 410, 330, 70, 70)); },
  lie: (x, y, m) => { const b = m.bend.p.breath, u = clamp((440 - y) / 300, 0, 1.1) * smooth(330, 420, x); done(x, y, x + 2 * b * bell(x, y, 470, 230, 80, 80), y - b * (2.6 * smooth(0, 0.5, u) + 5 * bell(x, y, 430, 210, 95, 85))); },
  wake: (x, y, m) => { const b = m.bend.p.breath, u = clamp((462 - y) / 320); done(x, y, x + 2.5 * b * bell(x, y, 500, 260, 80, 110), y - b * (1.2 * u + 5.5 * bell(x, y, 440, 230, 110, 110))); },
  curl: (x, y, m) => {
    const p = m.bend.p, b = p.breath, u = clamp((455 - y) / 390), back = smooth(330, 140, y); let X = x, Y = y;
    turn(X, Y, 228, 190, -p.earR * 13 * RAD * smooth(52, 8, Math.hypot(x - 222, (y - 128) * 0.8))); X = ox; Y = oy; turn(X, Y, 135, 300, p.earL * 12 * RAD * smooth(48, 8, Math.hypot(x - 98, (y - 296) * 1.2))); X = ox; Y = oy;
    X += (x - 320) * 0.016 * b * smooth(0, 0.6, u); Y -= b * (3 * smooth(0.1, 0.6, u) + 6 * back * Math.exp(-(((x - 350) / 210) ** 2)));
    done(x, y, X, Y - p.tip * 5 * Math.exp(-(((x - 175) / 75) ** 2)) * smooth(350, 400, y) * smooth(470, 430, y));
  },
  quarter: (x, y, m) => {
    const p = m.bend.p, h = smooth(290, 380, x) * smooth(330, 200, y), above = smooth(470, 380, y); turn(x, y, 380, 260, (-p.pitch * 0.5 + p.roll * 0.4) * RAD * h);
    done(x, y, ox, oy - p.breath * (2.2 * above + 1.5 * h) - 6 * p.rise * above);
  },
  walk: (x, y, m) => {
    leg(x, y, x, y, true, m.phase, m.go, clamp((292 - x) / 112)); leg(dx, dy, x, y, false, m.phase + 0.25, m.go, clamp((x - 282) / 96) * clamp((535 - x) / 95));
    whole(dx, dy, x, y, m); done(x, y, dx, dy);
  },
  "walk-hind": far(true, 27), "walk-front": far(false, 33),
  stretch: (x, y, m) => {
    const p = m.bend.p, u = m.stretch - 1, hips = smooth(330, 140, x) * smooth(400, 300, y), h = smooth(360, 430, x) * smooth(420, 330, y); let X = x + u * (26 * smooth(300, 520, x) - 12 * smooth(320, 120, x) * smooth(410, 330, y)), Y = y - u * 16 * hips + u * 8 * smooth(280, 400, x) * smooth(440, 300, y);
    turn(X, Y, 440, 340, -p.pitch * 0.5 * RAD * h); X = ox; Y = oy - p.breath * 2.5 * Math.exp(-(((x - 270) / 110) ** 2)) * smooth(400, 230, y);
    turn(X, Y, 462, 225, -p.earL * 14 * RAD * smooth(42, 8, Math.hypot(x - 462, y - 196))); turn(ox, oy, 535, 235, p.earR * 14 * RAD * smooth(42, 8, Math.hypot(x - 555, y - 222))); done(x, y, ox, oy);
  },
};
/** His tail in each drawing: root, how long, how far it swings, and which way is up. */
const TAILS: Record<string, { x: number; y: number; long: number; swing: number; way: 1 | -1; least: number; most: number }> = {
  half: { x: 455, y: 400, long: 170, swing: 9, way: -1, least: -1, most: 1.3 }, lie: { x: 592, y: 318, long: 165, swing: 7, way: -1, least: -0.4, most: 1.2 }, quarter: { x: 185, y: 310, long: 250, swing: 9, way: 1, least: -1.2, most: 1.2 }, walk: { x: 190, y: 226, long: 210, swing: 9, way: 1, least: -1.2, most: 1.2 }, stretch: { x: 135, y: 250, long: 235, swing: 9, way: 1, least: -1.2, most: 1.2 },
};
/** The shadow under him, in cat space: middle and half axes. */
export const SHADOWS: Record<string, [x: number, y: number, rx: number, ry: number]> = { sit: [6, -26, 262, 40], half: [70, -30, 300, 42], lie: [118, -46, 366, 56], wake: [20, -48, 330, 66], curl: [22, -50, 346, 66], quarter: [-30, -24, 262, 34], walk: [-8, -18, 330, 28], stretch: [10, -60, 440, 60] };

interface Part { name: string; mesh: Mesh; at: Float32Array; xy: Float32Array; move: Move | null; fur: Fur }
export class Key {
  readonly size: number; readonly head: Affine | null; readonly headL: Affine | null;
  private body: Part; private tail: Part | null = null; private legs: Part[] = []; private front: Part | null = null; private shut: Mesh | null = null; private shutOf: Uint16Array | null = null;
  /** For drawings that look at you: how the fur around his head goes along with it. */
  private W: Float32Array | null = null; private follow: Float32Array | null = null;
  /** The top of the head in this drawing is tucked in, so that it never looks out from behind the live one. */
  private tuck: Float32Array | null = null;

  constructor(private paint: Painter, private pack: Pack<GoldInfo>, private pictures: Record<string, Picture>, readonly name: string) {
    const info = pack.info.keys[name]; this.size = info.size; this.head = info.head ?? null; this.headL = info.headL ?? null;
    this.body = this.part(name, MOVES[name], (e, y) => (name === "curl" ? 0.4 : 0.85) * e ** 1.6 * smooth(-8, -80, y));
    if (pack.has(`${name}-tail`)) this.tail = this.part(`${name}-tail`, null, (e) => 0.3 + 0.45 * e);
    for (const l of ["walk-hind", "walk-front"]) if (name === "walk" && pack.has(l)) this.legs.push(this.part(l, MOVES[l], () => 0));
    if (name !== "walk" && pack.has(`${name}-front`)) this.front = this.part(`${name}-front`, MOVES[name], (e, y) => (name === "curl" ? 0.4 : 0.85) * e ** 1.6 * smooth(-8, -80, y));
    if (this.head && name !== "quarter" && name !== "curl") {
      const [a, b, c, d, e, f] = this.head, D = a * e - b * d, at = this.body.at, n = at.length / 2; this.W = new Float32Array(n * EACH); this.follow = new Float32Array(n); this.tuck = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) { const u = at[i * 2] - c, v = at[i * 2 + 1] - f, gx = (e * u - b * v) / D, gy = (a * v - d * u) / D; weigh(gx, gy, this.W, i * EACH); this.follow[i] = (1 - smooth(0.85, 1.35, Math.hypot((gx - 240) / 260, (gy - 230) / (gy > 230 ? 260 : 300)))) * smooth(-8, -70, at[i * 2 + 1]); const k = smooth(150, 60, gy) * smooth(260, 200, Math.abs(gx - 240)), tx = (240 - gx) * 0.07 * k, ty = (190 - gy) * 0.1 * k; this.tuck[i * 2] = a * tx + b * ty; this.tuck[i * 2 + 1] = d * tx + e * ty; }
    }
    if (pack.info.layers.walkShut && name === "walk") {
      const box = pack.info.layers.walkShut.box, tri = this.body.mesh.tri, xy = this.body.xy, t: number[] = [], inside = (i: number) => xy[i * 2] > box[0] - 9 && xy[i * 2] < box[2] + 9 && xy[i * 2 + 1] > box[1] - 9 && xy[i * 2 + 1] < box[3] + 9;
      for (let i = 0; i < tri.length; i += 3) if (inside(tri[i]) && inside(tri[i + 1]) && inside(tri[i + 2])) t.push(tri[i], tri[i + 1], tri[i + 2]);
      const used = [...new Set(t)], back = new Map(used.map((v, i) => [v, i])); this.shutOf = Uint16Array.from(used); this.shut = new Mesh(paint, Float32Array.from(used.flatMap((v) => [xy[v * 2], xy[v * 2 + 1], 1])), Uint16Array.from(t.map((v) => back.get(v)!)));
    }
  }
  private get solid() { return this.front ? [this.body, this.front] : this.legs.length ? [...this.legs, this.body] : [this.body]; }
  private part(name: string, move: Move | null, loose: (edge: number, y: number) => number): Part {
    const { pack } = this, xy = pack.numbers(`${name}.xy`), at = pack.numbers(`${name}.at`), edge = pack.numbers(`${name}.edge`), n = xy.length / 2, of = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { of[i * 3] = xy[i * 2]; of[i * 3 + 1] = xy[i * 2 + 1]; of[i * 3 + 2] = 1; }
    return { name, mesh: new Mesh(this.paint, of, pack.indices(`${name}.tri`)), at, xy, move, fur: new Fur(Float32Array.from({ length: n }, (_, i) => clamp(loose(edge[i], at[i * 2 + 1]))), name.endsWith("tail") ? 1.7 : 2.3, 0.32) };
  }
  /** Where the points of a part go for another pose, if there is a way between the two. */
  private way(part: string, to: string, flip: boolean) {
    const side = `${flip ? `${this.name}L` : this.name}${part.slice(this.name.length)}>${to}`, own = `${part}>${to.replace(/L$/, "")}`;
    return this.pack.has(side) ? { to: this.pack.numbers(side), mirror: false } : this.pack.has(own) ? { to: this.pack.numbers(own), mirror: flip } : null;
  }
  private ways = new Map<string, Toward | null>();
  private toward(part: string, to: string, flip: boolean, w: number): Toward | null {
    const k = `${part}>${to}${flip}`; let t = this.ways.get(k); if (t === undefined) { const q = this.way(part, to, flip); this.ways.set(k, (t = q && { ...q, w })); }
    if (t) t.w = w; return t;
  }

  /** `to`, `w`: on the way to this pose, 0 is here and 1 is there. */
  shape(m: Motion, place: Place, dt: number, flip: boolean, to: string | null, w: number) {
    const { size, W, follow, head } = this, bend = m.bend, q = bend.p.squash, here = 1 - w, f = flip ? -1 : 1;
    for (const p of this.solid) {
      const out = p.mesh.at, t = to ? this.toward(p.name, to, flip, w) : null, n = p.at.length / 2, sweep = p === this.front && to === "half" ? smooth(0.12, 0.66, w) : 0; if (p === this.front) this.swept = sweep > 0 ? 1 - smooth(0.6, 0.7, w) : -1;
      for (let i = 0; i < n; i++) {
        const ax = p.at[i * 2], ay = p.at[i * 2 + 1]; p.move!(p.xy[i * 2], p.xy[i * 2 + 1], m); let x = ax + dx * size * here, y = ay + dy * size * here;
        if (W && p === this.body && follow![i] > 0) { const o = i * EACH, k = follow![i], h = head!; bend.move(W, o); const u = (bend.x - W[o]) * k, v = (bend.y - W[o + 1]) * k; x += h[0] * u + h[1] * v + this.tuck![i * 2]; y += h[3] * u + h[4] * v + this.tuck![i * 2 + 1]; }
        x *= f; if (t) { x += w * ((t.mirror ? -1 : 1) * t.to[i * 2] - ax * f); y += w * (t.to[i * 2 + 1] - ay); }
        // Getting up: his tail sweeps off his feet and goes round to where the next drawing has it.
        if (sweep > 0) { x = 285 + (x - 285) * (1 - 0.8 * sweep); y = -62 + (y + 62) * (1 - 0.62 * sweep); }
        out[i * 2] = x; out[i * 2 + 1] = y;
      }
      squeeze(out, q); swing(p.fur, out, place, dt, m.time); toStage(out, place); p.mesh.send();
    }
    if (this.shut) { const a = this.shut.at, b = this.body.mesh.at, o = this.shutOf!; for (let i = 0; i < o.length; i++) { a[i * 2] = b[o[i] * 2]; a[i * 2 + 1] = b[o[i] * 2 + 1]; } this.shut.send(); }
    if (this.tail) {
      const T = TAILS[this.name], p = this.tail, out = p.mesh.at, t = to ? this.toward(p.name, to, flip, w) : null, pose = bend.p, a = clamp(pose.tail, T.least, T.most), b = clamp(pose.tip, T.least * 1.2, T.most * 1.2), hide = to && !t ? smooth(0, 0.7, w) : 0; this.hidden = hide >= 1; this.lone = Boolean(to && !t);
      // The root goes along with the body.
      this.body.move!(T.x, T.y, m); const rx = dx * here, ry = dy * here;
      for (let i = 0; i < p.at.length / 2; i++) {
        const x = p.xy[i * 2], y = p.xy[i * 2 + 1], h = clamp(Math.hypot(x - T.x, y - T.y) / T.long, 0, 1.15); turn(x, y, T.x, T.y, T.way * (T.swing * a * h + T.swing * 1.1 * b * h * h + (1.6 * Math.sin(m.time * 1.7 - h * 2) + 3.2 * m.go * Math.sin(m.phase * 2 * Math.PI - h * 2.4)) * h) * RAD);
        let X = (p.at[i * 2] + (ox - x + rx) * size) * f, Y = p.at[i * 2 + 1] + (oy - y + ry) * size;
        if (t) { X += w * ((t.mirror ? -1 : 1) * t.to[i * 2] - p.at[i * 2] * f); Y += w * (t.to[i * 2 + 1] - p.at[i * 2 + 1]); }
        // The other pose has no tail behind him: it slips away behind his back.
        else if (hide > 0) { const cx = T.x * size, cy = T.y * size, gx = (p.at[i * 2] - p.xy[i * 2] * size + cx) * f, gy = p.at[i * 2 + 1] - p.xy[i * 2 + 1] * size + cy; X = gx + (X - gx) * (1 - 0.75 * hide) - f * hide * 95 * size; Y = gy + (Y - gy) * (1 - 0.75 * hide); }
        out[i * 2] = X; out[i * 2 + 1] = Y;
      }
      squeeze(out, q); swing(p.fur, out, place, dt, m.time); toStage(out, place); p.mesh.send();
    }
  }
  private one(name: string, m: Mesh, alpha: number) { this.paint.use("sprite", {}, { a: this.pictures[name] }, alpha); m.draw(); }
  private swept = -1; private hidden = false; private lone = false;
  drawTail(alpha: number) { if (this.lone) alpha = this.hidden ? 0 : 1; if (this.tail && alpha > 0) this.one(this.tail.name, this.tail.mesh, alpha); }
  drawBody(alpha: number, shut = 0) {
    const l = this.paint.light;
    // The legs on the far side are a little darker.
    if (this.legs.length) { this.paint.tint([l[0] * 0.835, l[1] * 0.845, l[2] * 0.86]); for (const p of this.legs) this.one(p.name, p.mesh, alpha); this.paint.tint(l); }
    this.one(this.name, this.body.mesh, alpha); if (this.shut && shut > 0) this.one("walkShut", this.shut, alpha * shut);
  }
  /** What lies in front of his face: his tail, when he is curled up. */
  drawFront(alpha: number) { if (this.swept >= 0) alpha = this.swept; if (this.front && alpha > 0) this.one(this.front.name, this.front.mesh, alpha); }
  settle() { for (const p of [this.body, this.tail, this.front, ...this.legs]) p?.fur.settle(); }
}
