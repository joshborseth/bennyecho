/**
 * How the golden drawing bends. Which parts of him follow is decided once per point, in `weigh`; how far they move comes from the pose.
 * All places in here are pixels of that drawing (512 x 640).
 */
import type { Pose } from "./pose";
import { clamp, mix, smooth } from "./spring";

export type Line = [number, number][];
export const FLOOR = 606, MID = 252;
export const RAD = Math.PI / 180;
const HEAD_X = 232, HEAD_Y = 212, NECK_X = 248, NECK_Y = 352;
export const MOUTH_X = 235.5;
const bell = (x: number, y: number, cx: number, cy: number, r: number) => Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * r * r));
const dome = (x: number, y: number, cx: number, cy: number, rx: number, ry: number, p: number) => Math.max(0, 1 - ((x - cx) / rx) ** 2 - ((y - cy) / ry) ** 2) ** p;
const EAR_L = { x: 103, y: 130, nx: -0.612, ny: -0.791, px: 141, py: 103, tx: 100, ty: 50 }, EAR_R = { x: 253, y: 78, nx: 0.52, ny: -0.857, px: 300, py: 104, tx: 318, ty: 18 };

/** What a point of the drawing belongs to: `EACH` numbers per point, in this order. Flat numbers, because there are thousands of points in every picture. */
const X = 0, Y = 1, HEAD = 2, DEPTH = 3, EARL = 4, EARR = 5, TIPL = 6, TIPR = 7, BROWL = 8, BROWR = 9, INL = 10, INR = 11, EYEL = 12, EYER = 13, SMILEL = 14, SMILER = 15, NOSE = 16, PAD = 17, CHEST = 18, LIFT = 19, SWAY = 20, HIPL = 21, HIPR = 22, LEAN = 23, SIDE = 24;
export const EACH = 25;

export function weigh(x: number, y: number, w: Float32Array = new Float32Array(EACH), o = 0) {
  const earL = smooth(0, 42, (x - EAR_L.x) * EAR_L.nx + (y - EAR_L.y) * EAR_L.ny), earR = smooth(0, 48, (x - EAR_R.x) * EAR_R.nx + (y - EAR_R.y) * EAR_R.ny);
  const q = ((x - HEAD_X) / 158) ** 2 + ((y - 200) / 142) ** 2, ball = Math.max(0, 1 - q) ** 1.35;
  w[o + X] = x; w[o + Y] = y; w[o + HEAD] = smooth(470, 236, y); w[o + EARL] = earL; w[o + EARR] = earR;
  w[o + TIPL] = clamp(1 - Math.hypot(x - EAR_L.tx, y - EAR_L.ty) / 80); w[o + TIPR] = clamp(1 - Math.hypot(x - EAR_R.tx, y - EAR_R.ty) / 90);
  // How far a point stands out of the drawing towards us: a round head, his muzzle in front of it, the ears further back, his chest below.
  w[o + DEPTH] = 92 * ball + 34 * bell(x, y, 234, 236, 32) + 10 * bell(x, y, 233, 224, 12) - 30 * (earL + earR) + 26 * dome(x, y, 246, 400, 190, 150, 1.2);
  w[o + BROWL] = dome(x, y, 179, 150, 36, 18, 1.5); w[o + BROWR] = dome(x, y, 275, 134, 38, 18, 1.5); w[o + INL] = bell(x, y, 202, 156, 13); w[o + INR] = bell(x, y, 256, 141, 13);
  w[o + EYEL] = clamp(1 - Math.hypot((x - 180) / 46, (y - 180) / 40)) ** 0.9; w[o + EYER] = clamp(1 - Math.hypot((x - 276) / 46, (y - 164) / 40)) ** 0.9;
  w[o + SMILEL] = bell(x, y, 184, 257, 16); w[o + SMILER] = bell(x, y, 289, 244, 16); w[o + NOSE] = bell(x, y, 232, 222, 17);
  w[o + PAD] = bell(x, y, 206, 250, 19) + bell(x, y, 264, 241, 19);
  const chest = Math.exp(-(((y - 430) / 105) ** 2)) * smooth(610, 540, y), up = clamp((FLOOR - y) / 560, -0.1, 1.2);
  // How far breath lifts it, how far his weight and his body take it to the side, and how much it leans. His paws stay where they are.
  w[o + CHEST] = chest; w[o + LIFT] = smooth(0, 0.5, up) * (0.6 + 0.4 * up); w[o + SWAY] = smooth(0.02, 0.5, up); w[o + LEAN] = smooth(0, 0.35, up); w[o + SIDE] = (7 * chest + 3 * up * (1 - w[o + HEAD])) * (1 - smooth(560, 604, y));
  w[o + HIPL] = dome(x, y, 90, 520, 95, 120, 1); w[o + HIPR] = dome(x, y, 405, 520, 85, 120, 1);
  return w;
}
/** Weights of many points: x, y, x, y, .. */
export function weighAll(xy: Float32Array) { const n = xy.length / 2, w = new Float32Array(n * EACH); for (let i = 0; i < n; i++) weigh(xy[i * 2], xy[i * 2 + 1], w, i * EACH); return w; }

/** Turns x, y around a point. */
export let ox = 0, oy = 0;
export const turn = (x: number, y: number, cx: number, cy: number, a: number) => { const s = Math.sin(a), c = Math.cos(a), u = x - cx, v = y - cy; ox = cx + u * c - v * s; oy = cy + u * s + v * c; };

/** Sine and cosine for less than a radian, which is all his body ever turns; far quicker than the exact ones. */
const sin1 = (a: number) => { const q = a * a; return a * (1 - q / 6 * (1 - q / 20 * (1 - q / 42))); }, cos1 = (a: number) => { const q = a * a; return 1 - q / 2 * (1 - q / 12 * (1 - q / 30 * (1 - q / 56))); };

/**
 * `weigh` for points that are somewhere else in every picture, such as his eyelids and lips: read from a grid that is filled in as it is needed.
 * Everything in it changes slowly from place to place, so between the lines of the grid it is as good as exact.
 */
const CELL = 4, WIDE = 128, HIGH = 160, grid = new Float32Array(WIDE * HIGH * EACH), known = new Uint8Array(WIDE * HIGH);
export function weighQuick(x: number, y: number, w: Float32Array) {
  const u = x / CELL, v = y / CELL, i = Math.floor(u), j = Math.floor(v); if (i < 0 || j < 0 || i > WIDE - 2 || j > HIGH - 2) return weigh(x, y, w);
  const a = j * WIDE + i; for (const c of [a, a + 1, a + WIDE, a + WIDE + 1]) if (!known[c]) { known[c] = 1; weigh((c % WIDE) * CELL, Math.floor(c / WIDE) * CELL, grid, c * EACH); }
  const f = u - i, g = v - j, p = (1 - f) * (1 - g), q = f * (1 - g), r = (1 - f) * g, t = f * g, A = a * EACH, B = A + WIDE * EACH;
  for (let k = 2; k < EACH; k++) w[k] = grid[A + k] * p + grid[A + EACH + k] * q + grid[B + k] * r + grid[B + EACH + k] * t;
  w[X] = x; w[Y] = y; return w;
}

/** The parts of the pose that bend him, in the order in which `move` reads them. */
const PARTS = ["browL", "browR", "worry", "big", "smile", "nose", "puff", "earL", "flatL", "earR", "flatR", "near", "hx", "yaw", "hy", "pitch", "roll", "breath", "body", "rise", "shift", "lean"] as const satisfies (keyof Pose)[];

/** Everything of the pose that is the same for all points, worked out once per picture. */
export class Bend {
  private sy = 0; private cy = 1; private sp = 0; private cp = 1;
  /** Where the last point went. */
  x = 0; y = 0;
  /** The pose as plain numbers in a row: this is read many thousands of times for every picture. */
  private n = new Float64Array(PARTS.length);
  constructor(public p: Pose) {}
  ready() { for (let i = 0; i < PARTS.length; i++) this.n[i] = this.p[PARTS[i]]; const a = this.p.yaw * RAD, b = this.p.pitch * RAD; this.sy = Math.sin(a); this.cy = Math.cos(a); this.sp = Math.sin(b); this.cp = Math.cos(b); }
  /** Moves the point whose weights start at `o`. `dy`: what his mouth has already done to it. */
  move(w: Float32Array, o = 0, dy = 0) {
    const n = this.n, h = w[o + HEAD]; let x = w[o + X], y = w[o + Y] + dy;
    if (h > 0) {
      // FACE
      const browL = n[0], browR = n[1], worry = n[2], big = n[3], smile = n[4], nose = n[5], puff = n[6], earL = n[7], flatL = n[8], earR = n[9], flatR = n[10], near = n[11], hx = n[12], yaw = n[13], hy = n[14], pitch = n[15], roll = n[16];
      const bL = w[o + BROWL], bR = w[o + BROWR], iL = w[o + INL], iR = w[o + INR], eL = w[o + EYEL], eR = w[o + EYER], aL = w[o + EARL], aR = w[o + EARR];
      if (bL > 0) y -= 7 * browL * bL;
      if (bR > 0) y -= 7 * browR * bR;
      if (worry) { y -= worry * (5 * (iL + iR) - 2.2 * (bL + bR)); x -= worry * 1.6 * (iR - iL); }
      if (big && eL) { const k = big * 0.17 * eL * (2 - eL); x += (x - 180) * k; y += (y - 180) * k; }
      if (big && eR) { const k = big * 0.17 * eR * (2 - eR); x += (x - 276) * k; y += (y - 164) * k; }
      if (smile) { const sL = w[o + SMILEL], sR = w[o + SMILER]; x += smile * 3 * (sR - sL); y -= smile * 6.5 * (sL + sR); }
      if (nose) y -= 2.4 * nose * w[o + NOSE];
      if (puff) { const k = w[o + PAD]; x += (x - MOUTH_X) * 0.05 * puff * k; y += 1.6 * puff * k; }
      // EARS: they turn, and they can fold flat to the side.
      if (aL > 0) { const a = (-earL * 18 - flatL * 30) * RAD * aL - earL * 5 * RAD * w[o + TIPL] * aL, c = cos1(a), s = sin1(a), u = x - EAR_L.px, v = y - EAR_L.py; x = EAR_L.px + u * c - v * s; y = EAR_L.py + u * s + v * c; if (flatL) { const d = ((x - EAR_L.px) * EAR_L.nx + (y - EAR_L.py) * EAR_L.ny) * 0.26 * flatL * aL; x -= EAR_L.nx * d; y -= EAR_L.ny * d; } }
      if (aR > 0) { const a = (earR * 18 + flatR * 30) * RAD * aR + earR * 5 * RAD * w[o + TIPR] * aR, c = cos1(a), s = sin1(a), u = x - EAR_R.px, v = y - EAR_R.py; x = EAR_R.px + u * c - v * s; y = EAR_R.py + u * s + v * c; if (flatR) { const d = ((x - EAR_R.px) * EAR_R.nx + (y - EAR_R.py) * EAR_R.ny) * 0.26 * flatR * aR; x -= EAR_R.nx * d; y -= EAR_R.ny * d; } }
      // HEAD: a real turn in depth. What stands out moves most, the far side gets narrower, the near side a little larger.
      const U = x - HEAD_X, V = y - HEAD_Y, Z = w[o + DEPTH], U1 = U * this.cy + Z * this.sy, Z1 = Z * this.cy - U * this.sy, V1 = V * this.cp - Z1 * this.sp, Z2 = Z1 * this.cp + V * this.sp, s = (1 + Z2 * 0.00075) / (1 + Z * 0.00075);
      x += (U1 * s - U) * h; y += (V1 * s - V) * h;
      const size = 1 + 0.07 * near * h;
      x = NECK_X + (x - NECK_X) * size + (hx + yaw * 0.42) * h; y = NECK_Y + (y - NECK_Y) * size + (hy - pitch * 0.22) * h;
      if (roll) { const a = roll * RAD * h, c = cos1(a), s = sin1(a), u = x - NECK_X, v = y - NECK_Y; x = NECK_X + u * c - v * s; y = NECK_Y + u * s + v * c; }
    }
    // BODY: breath fills his chest and lifts everything above it; weight goes from one side to the other.
    const b = n[17], body = n[18], rise = n[19], shift = n[20], lean = n[21], chest = w[o + CHEST], hL = w[o + HIPL], hR = w[o + HIPR];
    x += (x - 250) * 0.017 * b * chest + body * w[o + SIDE];
    y -= (5.5 * b + 9 * rise) * w[o + LIFT] + (hL * Math.max(0, -shift) + hR * Math.max(0, shift)) * 5 + 1.6 * b * (hL + hR);
    x += 2.2 * b * (hR - hL) + shift * 9 * w[o + SWAY];
    if (lean) { const a = lean * 5.5 * RAD * w[o + LEAN], c = cos1(a), s = sin1(a), u = x - 250, v = y - (FLOOR - 40); x = 250 + u * c - v * s; y = FLOOR - 40 + u * s + v * c; }
    this.x = x; this.y = y;
  }
}

/** How much of a point is his head: this part of the golden drawing also lies on his other poses, so that his face never changes. */
const CHIN: Line = [[20, 228], [110, 248], [150, 288], [240, 318], [320, 285], [380, 245], [460, 196], [520, 190]];
export function headOf(x: number, y: number) { let i = 0; while (i < CHIN.length - 2 && x > CHIN[i + 1][0]) i++; const [a, b] = [CHIN[i], CHIN[i + 1]]; return smooth(15, -15, y - mix(a[1], b[1], clamp((x - a[0]) / (b[0] - a[0])))); }
/** From the golden drawing to where his head is in a pose: x' = a x + b y + c, y' = d x + e y + f. */
export type Affine = [number, number, number, number, number, number];
export const STRAIGHT: Affine = [1, 0, -MID, 0, 1, -FLOOR];
export const mixAffine = (a: Affine, b: Affine, u: number): Affine => {
  if (u <= 0) return a; if (u >= 1) return b;
  // Turn and size on their own, so that his head stays a head on the way; the middle of his face goes straight.
  const part = (m: Affine) => { const t = Math.atan2(m[3] - m[1], m[0] + m[4]), c = Math.cos(t), s = Math.sin(t); return [t, c * m[0] + s * m[3], c * m[1] + s * m[4], -s * m[0] + c * m[3], -s * m[1] + c * m[4]]; };
  const p = part(a), q = part(b), v = p.map((x, i) => mix(x, q[i], u)), c = Math.cos(v[0]), s = Math.sin(v[0]), A = c * v[1] - s * v[3], B = c * v[2] - s * v[4], D = s * v[1] + c * v[3], E = s * v[2] + c * v[4];
  const mx = (m: Affine) => m[0] * 235 + m[1] * 200 + m[2], my = (m: Affine) => m[3] * 235 + m[4] * 200 + m[5];
  return [A, B, mix(mx(a), mx(b), u) - A * 235 - B * 200, D, E, mix(my(a), my(b), u) - D * 235 - E * 200];
};
