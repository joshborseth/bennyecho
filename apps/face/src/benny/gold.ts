/**
 * The golden drawing, alive: his body while he sits, his face in every pose that looks at you, and his raised arms.
 * At rest it is that drawing, pixel for pixel. Everything here is worked out in the drawing's own pixels and then put into "cat space": his feet are 0, 0.
 */
import { type Affine, Bend, EACH, FLOOR, headOf, type Line, MID, MOUTH_X, ox, oy, RAD, STRAIGHT, turn, weigh, weighAll, weighQuick } from "./bend";
import { Fur } from "./fur";
import { band, type Box, Mesh, type Pack, type PackInfo, type Painter, type Picture } from "./paint";
import { clamp, mix, smooth } from "./spring";

interface Eye { iris: [number, number, number, number]; box: Box; up_out: Line; up_in: Line; lo_in: Line; lo_out: Line; sh_top: Line; sh_bot: Line; ha_top: Line; ha_bot: Line }
export interface GoldInfo extends PackInfo {
  lip: number[]; lipFrom: number; lipStep: number; open: { up: number[]; low: number[] }; round: { up: number[]; low: number[] }; eyes: { L: Eye; R: Eye };
  keys: Record<string, { size: number; head?: Affine; headL?: Affine }>; pairs: [string, string][];
}
/** Where he stands on the stage: the middle of his feet, his size, and whether he is mirrored. */
export interface Place { x: number; y: number; k: number; flip?: boolean }
/** On the way to another pose: where every point of a mesh goes, and how far along it is. */
export interface Toward { to: Float32Array; w: number; mirror?: boolean }

const WIDEST = 54;
/** His upper lip has a peak in the middle, his lower lip does not. How much lower that one starts, every second pixel from 160. */
const PEAK = Array.from({ length: 78 }, (_, i) => 9.2 * Math.max(0, 1 - (Math.abs(160 + i * 2 - 234.5) / 24) ** 1.15) ** 1.3);
const bell = (x: number, y: number, cx: number, cy: number, r: number) => Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * r * r));

/** Squeezed or stretched as a whole, his feet stay. Then from cat space to the stage. */
export function squeeze(at: Float32Array, q: number) {
  if (Math.abs(q) < 1e-4) return;
  for (let i = 0; i < at.length; i += 2) { const y = at[i + 1], up = clamp(-y / 560); at[i] += at[i] * 0.5 * q * (1 - 0.35 * up) * (1 - 0.7 * smooth(-46, -2, y)); at[i + 1] = y * (1 - q); }
}
export function toStage(at: Float32Array, { x, y, k, flip }: Place) { const f = flip ? -k : k; for (let i = 0; i < at.length; i += 2) { at[i] = x + at[i] * f; at[i + 1] = y + at[i + 1] * k; } }
/** The fur also feels that he himself goes somewhere, so his place on the stage is part of it. */
export function swing(fur: Fur, at: Float32Array, place: Place, dt: number, time: number, wind = 1, on?: Uint8Array | null) {
  const gx = (place.x / place.k) * (place.flip ? -1 : 1), gy = place.y / place.k;
  for (let i = 0; i < at.length; i += 2) { at[i] += gx; at[i + 1] += gy; }
  fur.swing(at, dt, time, wind, on);
  for (let i = 0; i < at.length; i += 2) { at[i] -= gx; at[i + 1] -= gy; }
}

/** A raised arm, from its own drawing: the leg it replaces, what is behind that leg, and the forearm. It turns around `ex`, `ey`; `dx`, `dy` go from there to the paw, `from` is how far down it starts. */
interface Arm { behind: Mesh; leg: Mesh; fore: Mesh; behindW: Float32Array; legW: Float32Array; elbowW: Float32Array; names: [behind: string, leg: string, fore: string]; side: 1 | -1; hip: number; ex: number; ey: number; dx: number; dy: number; from: number; short: number; chin: boolean }

export class Gold {
  private body: Mesh; private face: Mesh; private tail: Mesh;
  private W: Float32Array; private count: number; private rest: Float32Array; private mask: Float32Array; private onHead: Uint8Array; private faceOf: Uint16Array; private side: Int8Array; private lipAt: Float32Array; private deep: Float32Array; private lipOf: Float32Array;
  private arms: { think: Arm; wave: Arm; left: Arm }; private tailH: Float32Array; private tailSide: Float32Array;
  private fur: Fur; private tailFur: Fur;
  private skin = {} as Record<"L" | "R", Uint16Array>;
  private ball: Mesh; private lids: Mesh; private inner: Mesh; private lips: Mesh; private skinMesh = {} as Record<"L" | "R", Mesh>;
  // His mouth in this picture: upper and lower lip for every second pixel.
  private n: number; private up: Float32Array; private low: Float32Array; private soft: Float32Array; private half = 30;
  private info: GoldInfo;

  constructor(private paint: Painter, pack: Pack<GoldInfo>, private pictures: Record<string, Picture>, private bend: Bend) {
    const info = (this.info = pack.info);
    const mesh = (n: string, moving = false) => { const xy = pack.numbers(`${n}.xy`), of = new Float32Array((xy.length / 2) * 3); for (let i = 0; i < xy.length / 2; i++) { of[i * 3] = xy[i * 2]; of[i * 3 + 1] = xy[i * 2 + 1]; of[i * 3 + 2] = 1; } return new Mesh(paint, of, pack.indices(`${n}.tri`), moving); };
    const weights = (m: Mesh) => { const xy = new Float32Array((m.of.length / 3) * 2); for (let i = 0; i < xy.length / 2; i++) { xy[i * 2] = m.of[i * 3]; xy[i * 2 + 1] = m.of[i * 3 + 1]; } return weighAll(xy); };
    this.body = mesh("body"); this.tail = mesh("tail");
    const W = (this.W = weights(this.body)), count = (this.count = W.length / EACH), px = (i: number) => W[i * EACH], py = (i: number) => W[i * EACH + 1];
    this.rest = new Float32Array(count * 2); for (let i = 0; i < count; i++) { this.rest[i * 2] = px(i) - MID; this.rest[i * 2 + 1] = py(i) - FLOOR; }
    // His head once more on its own, thin at the edge: it lies on the drawings of his other poses.
    this.mask = Float32Array.from({ length: count }, (_, i) => headOf(px(i), py(i))); this.onHead = new Uint8Array(count);
    { const t: number[] = [], tri = this.body.tri, m = this.mask; for (let i = 0; i < tri.length; i += 3) if (m[tri[i]] + m[tri[i + 1]] + m[tri[i + 2]] > 0) t.push(tri[i], tri[i + 1], tri[i + 2]);
      const used = [...new Set(t)], back = new Map(used.map((v, i) => [v, i])); this.faceOf = Uint16Array.from(used); for (const v of used) this.onHead[v] = 1;
      this.face = new Mesh(paint, Float32Array.from(used.flatMap((v) => [px(v), py(v), m[v]])), Uint16Array.from(t.map((v) => back.get(v)!))); }
    const right = { behind: mesh("behind"), leg: mesh("leg", true) }, other = { behind: mesh("behindL"), leg: mesh("legL", true) }, elbowW = weigh(388, 418);
    const arm = (own: typeof right, fore: string, rest: Omit<Arm, "behind" | "leg" | "fore" | "behindW" | "legW" | "elbowW" | "names">): Arm => ({ ...own, fore: mesh(fore, true), behindW: weights(own.behind), legW: weights(own.leg), elbowW: rest.side > 0 ? elbowW : weigh(rest.ex, rest.ey), names: rest.side > 0 ? ["behind", "leg", fore] : ["behindL", "legL", fore], ...rest });
    this.arms = {
      think: arm(right, "think", { side: 1, hip: 385, ex: 388, ey: 418, dx: -91, dy: -173, from: -126, short: 0.26, chin: true }),
      wave: arm(right, "arm", { side: 1, hip: 385, ex: 370, ey: 396, dx: 47, dy: -160, from: 140, short: 0.2, chin: false }),
      left: arm(other, "left", { side: -1, hip: 128, ex: 112, ey: 420, dx: -47, dy: -160, from: -140, short: 0.2, chin: false }),
    };
    this.side = pack.signs("body.side");
    this.n = info.lip.length; this.up = new Float32Array(this.n); this.low = new Float32Array(this.n); this.soft = new Float32Array(this.n);

    const edge = pack.numbers("body.edge");
    this.fur = new Fur(Float32Array.from({ length: count }, (_, i) => {
      // His ruff swings, most at its tips; his face is firm, his paws stand on the floor.
      const x = px(i), y = py(i), w = (k: number) => W[i * EACH + k], hips = Math.max(w(21), w(22)), ruff = smooth(250, 330, y) * smooth(612, 540, y), sides = smooth(150, 240, y) * smooth(0.55, 0.95, Math.min(1, Math.abs(x - 250) / 200));
      const inside = 0.36 * ruff * (1 - 0.7 * hips), tip = edge[i] ** 1.5 * Math.max(ruff, sides) * (1 - 0.72 * smooth(0, 0.3, hips)) * (1 - smooth(560, 604, y)), beard = 0.55 * bell(x, y, 244, 560, 34) * smooth(606, 575, y), ears = 0.5 * (w(4) * w(6) + w(5) * w(7));
      return clamp(Math.max(inside, 0.95 * tip, beard, ears, 0.25 * sides));
    }));
    // The tail hangs on a spine from its root to its tip.
    this.tailH = Float32Array.from({ length: this.tail.of.length / 3 }, (_, i) => clamp((556 - this.tail.of[i * 3 + 1]) / 200, 0, 1.05));
    this.tailSide = Float32Array.from(this.tailH, (_, i) => clamp((this.tail.of[i * 3] - 452) / 38));
    this.tailFur = new Fur(Float32Array.from(this.tailH, (h, i) => clamp(0.25 + 0.5 * h * this.tailSide[i] + 0.3 * h)), 1.7, 0.3);

    // How the opening mouth pulls at each point: above the lips only close by, below them the whole chin.
    const lipY = (x: number) => { const u = clamp((x - info.lipFrom) / info.lipStep, 0, this.n - 1.001), i = Math.floor(u); return mix(info.lip[i], info.lip[i + 1], u - i); };
    this.lipOf = new Float32Array(count); this.lipAt = new Float32Array(count); this.deep = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const x = px(i), y = py(i);
      if (x < info.lipFrom + 4 || x > info.lipFrom + (this.n - 3) * info.lipStep || y > 352 || y < 215) continue;
      const d = y - lipY(x), ends = smooth(164, 180, x) * smooth(312, 294, x);
      this.lipAt[i] = this.side[i] < 0 ? -Math.exp(-(d * d) / (2 * 8 * 8)) * ends : clamp((350 - y) / (350 - lipY(x))) * ends;
      this.deep[i] = smooth(0, 18, d); this.lipOf[i] = (x - info.lipFrom) / info.lipStep;
    }

    // Closed eyes: the parts of the body mesh around them, once more, painted with skin.
    for (const e of ["L", "R"] as const) {
      const b = info.eyes[e].box, t: number[] = [], tri = this.body.tri, of = this.body.of, inBox = (i: number) => of[i * 3] > b[0] - 5 && of[i * 3] < b[2] + 5 && of[i * 3 + 1] > b[1] - 5 && of[i * 3 + 1] < b[3] + 5;
      for (let i = 0; i < tri.length; i += 3) if (inBox(tri[i]) && inBox(tri[i + 1]) && inBox(tri[i + 2])) t.push(tri[i], tri[i + 1], tri[i + 2]);
      const used = [...new Set(t)], back = new Map(used.map((v, i) => [v, i]));
      this.skin[e] = Uint16Array.from(used);
      this.skinMesh[e] = new Mesh(paint, Float32Array.from(used.flatMap((v) => [of[v * 3], of[v * 3 + 1], 1])), Uint16Array.from(t.map((v) => back.get(v)!)));
    }
    const p = this.points = info.eyes.L.up_in.length;
    this.ball = new Mesh(paint, new Float32Array(p * 5 * 2 * 3), Uint16Array.from([...band(p, 5), ...band(p, 5, p * 5)]), true);
    this.lids = new Mesh(paint, new Float32Array(p * 2 * 4 * 3), Uint16Array.from([0, 1, 2, 3].flatMap((k) => band(p, 2, k * 2 * p))), true);
    const m = (this.across = 41);
    // Dark, jaw, fangs and the small round mouth, one after the other.
    this.inner = new Mesh(paint, new Float32Array(m * 2 * 4 * 3), Uint16Array.from([0, 1, 2, 3].flatMap((k) => band(m, 2, k * 2 * m))), true);
    this.lips = new Mesh(paint, new Float32Array(m * 2 * 2 * 3), Uint16Array.from([0, 1].flatMap((k) => band(m, 2, k * 2 * m))), true);
  }
  private points: number;
  private across: number;

  // HIS MOUTH
  private shapeMouth() {
    const { info, up, low, soft, n } = this, p = this.bend.p, open = clamp(p.open, 0, 1.25), w = clamp(p.wide, -1, 1), a = smooth(0, 0.25, open);
    const half = (this.half = (w < 0 ? mix(37, 15, -w) : mix(37, WIDEST, w)) * mix(0.8, 1, a)), round = Math.max(0, -w), high = 57 * mix(1, 0.62, round);
    for (let i = 0; i < n; i++) {
      const x = info.lipFrom + i * info.lipStep, lip = info.lip[i], u = (x - MOUTH_X) / half, inside = Math.abs(u) < 1, v = Math.abs(u);
      const cos = inside ? Math.cos((Math.PI / 2) * u) : 0, g = inside ? mix(cos ** 1.65, (1 - v * v) ** 0.62, round) : 0;
      // The upper lip goes up a little, most where it is drawn that way in the picture with the open mouth.
      const lift = (info.open.up[i] - lip) * Math.min(1, open * 1.1) * mix(0.62, 1, Math.max(0, w)) * (1 - 0.55 * round) * smooth(1.35, 0.7, v);
      up[i] = lift; low[i] = lift + open * high * g + (inside ? PEAK[i] * smooth(0, 0.22, open) * (1 - 0.5 * round) * Math.min(1, (1 - v) * 4) : 0);
    }
    for (let i = 0; i < n; i++) { let s = 0, t = 0; for (let j = -10; j <= 10; j += 2) { const k = clamp(i + j, 0, n - 1), g = Math.exp(-(j * j) / 50); s += (low[k] - up[k] * 0.4) * g; t += g; } soft[i] = s / t; }
  }
  private atLip(a: Float32Array, u: number) { const i = Math.floor(u), f = u - i; return a[i] * (1 - f) + a[i + 1] * f; }
  /** A point near his mouth or eyes that is not part of a mesh. */
  private point(x: number, y: number, out: Float32Array, i: number) { const b = this.bend, m = this.head; b.move(weighQuick(x, y, this.one)); out[i * 2] = m[0] * b.x + m[1] * b.y + m[2]; out[i * 2 + 1] = m[3] * b.x + m[4] * b.y + m[5]; }
  private one = new Float32Array(EACH);
  /** Where his head is now. */
  private head: Affine = STRAIGHT;
  private lipHeight(x: number, a: Float32Array | number[]) { const u = clamp((x - this.info.lipFrom) / this.info.lipStep, 0, this.n - 1.001), i = Math.floor(u); return a[i] * (1 - (u - i)) + a[i + 1] * (u - i); }

  private shapeInside() {
    const { inner, lips, across: m, info } = this, half = this.half * 0.995, open = this.bend.p.open, small = smooth(0.35, 0.8, -this.bend.p.wide) * smooth(0.05, 0.2, open);
    const set = (mesh: Mesh, i: number, x: number, y: number, gx: number, gy: number, gz = 1) => { mesh.of[i * 3] = gx; mesh.of[i * 3 + 1] = gy; mesh.of[i * 3 + 2] = gz; this.point(x, y, mesh.at, i); };
    for (let k = 0; k < m; k++) {
      const u = (k / (m - 1)) * 2 - 1, x = MOUTH_X + u * half, sx = MOUTH_X + u * WIDEST * 0.985, lip = this.lipHeight(x, info.lip), U = lip + this.lipHeight(x, this.up), L = lip + this.lipHeight(x, this.low), so = this.lipHeight(sx, info.open.up), sl = this.lipHeight(sx, info.open.low);
      set(inner, k, x, U - 1.5, x, U, 1); set(inner, m + k, x, L + 0.5, x, L, 1);
      // Tongue, lower teeth and lip ride on the jaw; as it closes they go up behind the upper lip.
      const tall = (sl - so) * mix(0.74, 1, clamp(open)) * mix(1, 0.8, Math.max(0, -this.bend.p.wide));
      set(inner, m * 2 + k, x, L + 0.6 - tall, sx, so); set(inner, m * 3 + k, x, L + 1.2, sx, sl + 1.2);
      const fang = clamp(open * 1.7, 0.25, 1);
      set(inner, m * 4 + k, x, U - 3 * fang, sx, so - 3); set(inner, m * 5 + k, x, U + 27 * fang, sx, so + 27);
      const rx = 236.5 + u * 13.1, ri = clamp(rx - 222, 0, 28.99), r0 = Math.floor(ri), ru = mix(info.round.up[r0], info.round.up[r0 + 1], ri - r0), rl = mix(info.round.low[r0], info.round.low[r0 + 1], ri - r0);
      set(inner, m * 6 + k, x, U - 1, rx, ru, small); set(inner, m * 7 + k, x, L + 1, rx, rl + 1, small);
      // Ink along both lips, thin at the corners.
      const ink = (1.15 * Math.min(1, (1 - Math.abs(u)) * 7) + 0.12), on = smooth(0.012, 0.07, open);
      set(lips, k, x, U - ink, 0, 0, on); set(lips, m + k, x, U + ink, 0, 0, on); set(lips, m * 2 + k, x, L - ink * 0.9, 0, 0, on); set(lips, m * 3 + k, x, L + ink * 0.9, 0, 0, on);
    }
    inner.send(); lips.send();
  }

  // HIS EYES
  private shapeEye(e: "L" | "R", first: number) {
    const E = this.info.eyes[e], p = this.bend.p, n = this.points, joy = clamp(p.joy), c = clamp(e === "L" ? p.shutL : p.shutR), squint = clamp(p.squint) * (1 - c);
    const ease = mix(c < 1 ? c * (1 - 0.25 * joy) : 1, c * c * (3 - 2 * c), 0.5), under = mix(smooth(0.5, 1, c), smooth(0.1, 1, c), joy), arch = 4 * c * (1 - c) * 6.5 * (1 - joy);
    const { ball, lids } = this;
    for (let i = 0; i < n; i++) {
      const g = (l: Line) => l[i], tx = mix(g(E.sh_top)[0], g(E.ha_top)[0], joy), ty = mix(g(E.sh_top)[1], g(E.ha_top)[1], joy), bx = mix(g(E.sh_bot)[0], g(E.ha_bot)[0], joy), by = mix(g(E.sh_bot)[1], g(E.ha_bot)[1], joy), a = Math.sin((i / (n - 1)) * Math.PI), bow = a * arch;
      const uox = mix(g(E.up_out)[0], tx, ease), uoy = mix(g(E.up_out)[1], ty, ease) - bow, uix = mix(g(E.up_in)[0], bx, ease), uiy = mix(g(E.up_in)[1], by, ease) - bow;
      // A smile pushes the lower lid up as well.
      const lift = squint * a * 9, mx = (tx + bx) / 2, my = (ty + by) / 2, lix = mix(g(E.lo_in)[0], mx, under), liy = Math.max(uiy, mix(g(E.lo_in)[1], my, under) - lift), lox = mix(g(E.lo_out)[0], bx, under), loy = Math.max(uoy, mix(g(E.lo_out)[1], by, under) - lift * 0.8);
      for (let r = 0; r < 5; r++) { const v = r / 4, k = first * n * 5 + r * n + i, x = mix(uix, lix, v), y = mix(uiy, liy, v); ball.of[k * 3] = x; ball.of[k * 3 + 1] = y; ball.of[k * 3 + 2] = Math.max(0, y - uiy); this.point(x, y, ball.at, k); }
      const base = first * n * 4, ink = Math.max(smooth(0, 0.1, c), 0), low = Math.max(ink, smooth(0, 0.25, squint)), put = (k: number, x: number, y: number, z: number) => { lids.of[(base + k) * 3 + 2] = z; this.point(x, y, lids.at, base + k); };
      put(i, uox, uoy, ink); put(n + i, uix, uiy, ink); put(n * 2 + i, lix, liy, low); put(n * 3 + i, lox, loy, low);
    }
  }

  /**
   * Works out where every point is now. `head`: where his head is; `full`: his body is this drawing too, perhaps on its way to another pose; otherwise only his head is needed.
   */
  shape(place: Place, dt: number, time: number, head: Affine, full: boolean, toward?: Toward | null) {
    const { bend, body, W, lipAt, mask, onHead, count, rest } = this, p = bend.p, at = body.at, w = toward?.w ?? 0, to = toward?.to, [a, b, c, d, e, f] = (this.head = head);
    this.shapeMouth();
    for (let i = 0; i < count; i++) {
      if (!full && !onHead[i]) continue;
      const l = lipAt[i]; let dy = 0;
      if (l !== 0) { const u = this.lipOf[i]; dy = l < 0 ? this.atLip(this.up, u) * -l : mix(this.atLip(this.low, u), this.atLip(this.soft, u), this.deep[i]) * l; }
      bend.move(W, i * EACH, dy);
      const m = full ? mask[i] : 1; let x = 0, y = 0;
      if (m < 1) { x = bend.x - MID; y = bend.y - FLOOR; if (to) { x += w * (to[i * 2] - rest[i * 2]); y += w * (to[i * 2 + 1] - rest[i * 2 + 1]); } }
      if (m > 0) { x += (a * bend.x + b * bend.y + c - x) * m; y += (d * bend.x + e * bend.y + f - y) * m; }
      at[i * 2] = x; at[i * 2 + 1] = y;
    }
    squeeze(at, p.squash);
    swing(this.fur, at, place, dt, time, 1, full ? null : onHead);
    const face = this.face.at, of = this.faceOf; for (let i = 0; i < of.length; i++) { face[i * 2] = at[of[i] * 2]; face[i * 2 + 1] = at[of[i] * 2 + 1]; }
    for (const e of ["L", "R"] as const) { const s = this.skin[e], a = this.skinMesh[e].at; for (let i = 0; i < s.length; i++) { a[i * 2] = at[s[i] * 2]; a[i * 2 + 1] = at[s[i] * 2 + 1]; } }
    this.shapeEye("L", 0); this.shapeEye("R", 1); squeeze(this.ball.at, p.squash); squeeze(this.lids.at, p.squash);
    if (p.open > 0.004) { this.shapeInside(); squeeze(this.inner.at, p.squash); squeeze(this.lips.at, p.squash); }
    const list = [this.face, this.ball, this.lids, this.skinMesh.L, this.skinMesh.R]; if (full) list.push(body); if (p.open > 0.004) list.push(this.inner, this.lips);
    for (const m of list) { toStage(m.at, place); m.send(); }
    if (full && !to) { if (p.arm > 0.001) this.shapeArm(place, p.wave > 0.5 ? this.arms.wave : this.arms.think, p.arm, p.armTurn, p.wrist); if (p.left > 0.001) this.shapeArm(place, this.arms.left, p.left, p.leftTurn, p.leftWrist); }
  }
  /** His tail while he sits: a wave runs from the root to the tip. */
  shapeTail(place: Place, dt: number, time: number, toward?: Toward | null) {
    const t = this.tail, p = this.bend.p, w = toward?.w ?? 0, to = toward?.to;
    for (let i = 0; i < this.tailH.length; i++) {
      const h = this.tailH[i], x = t.of[i * 3], y = t.of[i * 3 + 1];
      turn(x, y, 436, 552, (p.tail * 11 * h ** 0.85 + p.tip * 13 * h * h) * RAD);
      let X = ox + p.tip * 2 * this.tailSide[i] + p.shift * 4 * h + 0.8 * p.breath - MID, Y = oy - p.breath * 1.5 * h - p.rise * 6 * h - FLOOR;
      if (to) { X += w * (to[i * 2] - x + MID); Y += w * (to[i * 2 + 1] - y + FLOOR); }
      t.at[i * 2] = X; t.at[i * 2 + 1] = Y;
    }
    squeeze(t.at, p.squash); swing(this.tailFur, t.at, place, dt, time); toStage(t.at, place); t.send();
  }
  // HIS ARMS
  private shapeArm(place: Place, a: Arm, u: number, turned: number, wrist: number) {
    const { bend } = this, { behind, leg, fore: mesh, side: f } = a;
    for (let i = 0; i < behind.at.length / 2; i++) { bend.move(a.behindW, i * EACH); behind.at[i * 2] = bend.x; behind.at[i * 2 + 1] = bend.y; }
    // First his paw leaves the floor: the leg gets shorter towards us ..
    const lift = smooth(0, 0.24, u), gone = smooth(0.16, 0.2, u);
    for (let i = 0; i < leg.at.length / 2; i++) {
      const wx = leg.of[i * 3], wy = leg.of[i * 3 + 1], d = clamp((wy - 462) / 150); turn(wx, wy - lift * 62 * d, a.hip, 462, f * lift * 14 * RAD * d);
      const x = ox, y = oy; bend.move(a.legW, i * EACH); leg.at[i * 2] = x + (bend.x - wx) * (1 - 0.5 * lift); leg.at[i * 2 + 1] = y + (bend.y - wy) * (1 - 0.5 * lift); leg.of[i * 3 + 2] = 1 - gone;
    }
    bend.move(a.elbowW); const sx = bend.x - a.elbowW[0], sy = bend.y - a.elbowW[1];
    // .. then the forearm swings up in front of his chest, around the elbow. Up at his chin the paw goes along with his head.
    const s = smooth(0.1, 1, u) + Math.max(0, u - 1) * 0.8, { ex, ey, dx, dy } = a, long = Math.hypot(dx, dy);
    bend.move(weigh(262, 262, this.one)); const hx = bend.x - 262, hy = bend.y - 262;
    const base = (1 - s) * a.from, size = 1 - a.short * Math.sin(Math.PI * clamp(s)) - 0.11 * (1 - clamp(s)), seen = smooth(0.15, 0.19, u), cover = smooth(0.3, 0.75, s);
    for (let i = 0; i < mesh.of.length / 3; i++) {
      const x = mesh.of[i * 3], y = mesh.of[i * 3 + 1], t = clamp(((x - ex) * dx + (y - ey) * dy) / (long * long), -0.1, 1.15), angle = base + turned * (0.75 + 0.25 * t) + wrist * smooth(0.45, 1.05, t);
      turn(ex + (x - ex) * size, ey + (y - ey) * size, ex, ey, angle * RAD);
      const follow = a.chin ? clamp(t) * smooth(0.7, 1, s) * clamp(1 - Math.abs(turned) / 25) : 0;
      mesh.at[i * 2] = ox + mix(sx, hx, follow); mesh.at[i * 2 + 1] = oy + mix(sy, hy, follow);
      // While it hangs low, his ruff lies over the elbow.
      mesh.of[i * 3 + 2] = seen * mix(smooth(0.12, 0.5, t), 1, cover);
    }
    for (const m of [behind, leg, mesh]) { const at = m.at; for (let i = 0; i < at.length; i += 2) { at[i] -= MID; at[i + 1] -= FLOOR; } squeeze(at, bend.p.squash); toStage(at, place); m.send(); }
  }
  // PAINTING
  private paintOne(name: string, m: Mesh, alpha: number) { this.paint.use("sprite", {}, { a: this.pictures[name] }, alpha); m.draw(); }
  drawTail(alpha = 1) { this.paintOne("tail", this.tail, alpha); }
  /** The dark of his mouth with tongue and teeth; what lies over it has a hole there. */
  private drawMouth(alpha: number) {
    const { paint, pictures: q } = this, p = this.bend.p, strip = (this.across - 1) * 6; if (p.open <= 0.004) return;
    paint.use("plain", { ink: [0.075, 0.02, 0.025, 1] }, {}, alpha); this.inner.draw(strip);
    paint.use("sprite", {}, { a: q.jaw }, alpha); this.inner.draw(strip, strip);
    if (p.open > 0.12) { paint.use("sprite", {}, { a: q.fangs }, alpha * smooth(0.12, 0.3, p.open)); this.inner.draw(strip, strip * 2); }
    if (p.wide < -0.35) { paint.use("sprite", {}, { a: q.round }, alpha); this.inner.draw(strip, strip * 3); }
  }
  private drawEyes(alpha: number) {
    const { paint, pictures: q } = this, p = this.bend.p;
    if (p.open > 0.004) { paint.use("plain", { ink: [0.03, 0.02, 0.025, 1] }, {}, alpha); this.lips.draw(); }
    for (const e of ["L", "R"] as const) {
      const c = clamp(e === "L" ? p.shutL : p.shutR), first = e === "L" ? 0 : 1, E = this.info.eyes[e], n = this.points;
      if (c > 0) { paint.use("skin", { how: [smooth(0, 0.75, c), smooth(0, 0.1, c), clamp(p.joy)] }, { a: q[`shut${e}`], b: q[`happy${e}`], z: q[`zone${e}`] }, alpha); this.skinMesh[e].draw(); }
      if (c < 0.999) { paint.use("eye", { iris: E.iris, look: [p.gx, p.gy, p.pupil, p.shine], lid: 0.45 * smooth(0, 0.3, c) }, { a: q[`white${e}`], b: q[`iris${e}`], z: q[`light${e}`] }, alpha); this.ball.draw((n - 1) * 4 * 6, first * (n - 1) * 4 * 6); }
      if (c > 0 || p.squint > 0) { paint.use("plain", { ink: [0.03, 0.02, 0.025, 1] }, {}, alpha); this.lids.draw((n - 1) * 2 * 6, first * (n - 1) * 2 * 6); }
    }
  }
  /** Only his body, for the change to another pose: his head comes after it. */
  drawBody(alpha = 1) { this.paintOne("body", this.body, alpha); }
  /** His head, over whichever body he has now. */
  drawHead(alpha = 1) { this.drawMouth(alpha); this.paintOne("body", this.face, alpha); this.drawEyes(alpha); }
  /** All of him, sitting. */
  drawAll() {
    const { paint, pictures: q } = this, p = this.bend.p, up = ([[p.wave > 0.5 ? this.arms.wave : this.arms.think, p.arm], [this.arms.left, p.left]] as const).filter(([, u]) => u > 0.001);
    this.drawMouth(1); this.drawBody();
    for (const [a, u] of up) {
      const f = smooth(0, 0.06, u);
      if (a.side < 0) { paint.mode("erase"); paint.use("sprite", {}, { a: q.holeL }, f); a.behind.draw(); paint.mode("over"); }
      this.paintOne(a.names[0], a.behind, f);
    }
    this.drawEyes(1);
    // Last, over his chest and face.
    for (const [a, u] of up) { if (u < 0.3) this.paintOne(a.names[1], a.leg, 1); this.paintOne(a.names[2], a.fore, 1); }
  }
  settle() { this.fur.settle(); this.tailFur.settle(); }
}
