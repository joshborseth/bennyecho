/** All of him: draws whichever pose he is in, and every picture on the way from one pose to another. */
import { type Affine, Bend, mixAffine, STRAIGHT } from "./bend";
import { Gold, type GoldInfo, type Place } from "./gold";
import { Key, type Motion, SHADOWS } from "./keys";
import { Mesh, type Pack, type Painter, type Picture } from "./paint";
import type { Pose } from "./pose";
import { mix, smooth } from "./spring";

/** `sit` is the golden drawing. With an L he looks to the left. */
export type Stand = "sit" | "half" | "lie" | "wake" | "curl" | "quarter" | "walk" | "stretch" | "quarterL" | "walkL" | "stretchL";
/** Between two poses: `u` 0 is all `from`, 1 is all `to`. */
export interface Between { from: Stand; to: Stand; u: number }
const plain = (s: Stand) => s.replace(/L$/, ""), left = (s: Stand) => s.endsWith("L");
/** Poses in which he looks at you have the live face. */
const faces = (s: Stand) => s === "sit" || s === "half" || s === "lie" || s === "wake";
/** When one drawing takes over from the other. */
const change = (from: Stand, to: Stand): [number, number] => { const k = `${from}>${to}`; return k === "curl>wake" ? [0.62, 0.84] : k === "wake>curl" ? [0.16, 0.38] : k.includes("half") && k.includes("wake") ? [0.3, 0.6] : [0.36, 0.6]; };

export class Puppet {
  private pictures: Record<string, Picture> = {};
  private bend: Bend; private gold: Gold; private keys = new Map<string, Key>(); private ground: Mesh; private awake = new Set<string>(["sit"]);
  /** Where he is in a step, how much he walks, and how far he stretches. */
  phase = 0.5; go = 0; stretch = 1;
  /** 0: no shadow on the floor. */
  shade = 1;
  private now: Between = { from: "sit", to: "sit", u: 0 };

  constructor(private paint: Painter, private pack: Pack<GoldInfo>, public pose: Pose) {
    for (const [n, l] of Object.entries(pack.info.layers)) this.pictures[n] = paint.picture(pack.image(n), l.box);
    this.bend = new Bend(pose); this.gold = new Gold(paint, pack, this.pictures, this.bend);
    for (const n of Object.keys(pack.info.keys)) if (n !== "sit") this.keys.set(n, new Key(paint, pack, this.pictures, n));
    this.ground = new Mesh(paint, new Float32Array([-1, -1, 0.5, 1, -1, 0.5, -1, 1, 0.5, 1, 1, 0.5]), new Uint16Array([0, 1, 2, 1, 3, 2]));
  }
  private ways = new Map<string, Float32Array>();
  private way(name: string) { let w = this.ways.get(name); if (!w) this.ways.set(name, (w = this.pack.numbers(name))); return w; }
  private headIn(s: Stand): Affine { if (s === "sit") return STRAIGHT; const k = this.keys.get(plain(s))!; return (left(s) ? k.headL : k.head) ?? STRAIGHT; }
  /** Where the middle of his face is, from his feet. */
  headAt(b: Between = this.now) { const at = (s: Stand) => { const m = plain(s) === "walk" ? [275, -400] : plain(s) === "stretch" ? [260, -270] : null; if (m) return [left(s) ? -m[0] : m[0], m[1]]; const a = this.headIn(s); return [a[0] * 232 + a[1] * 195 + a[2], a[3] * 232 + a[4] * 195 + a[5]]; }, p = at(b.from), q = at(b.to); return { x: mix(p[0], q[0], b.u), y: mix(p[1], q[1], b.u) }; }

  update(b: Between, place: Place, dt: number, time: number) {
    const { bend, gold } = this, one = b.u <= 0 || b.from === b.to ? b.from : b.u >= 1 ? b.to : null; this.now = one ? { from: one, to: one, u: 0 } : b;
    bend.p = this.pose; bend.ready();
    const m: Motion = { bend, time, phase: this.phase, go: this.go, stretch: this.stretch }, { from, to, u } = this.now, use = one ? [[one, null, 0] as const] : [[from, to, u] as const, [to, from, 1 - u] as const], names = new Set(use.map(([s]) => plain(s)));
    // A drawing that was away has no swing left in its fur.
    for (const n of names) if (!this.awake.has(n) && n !== "sit") this.keys.get(n)!.settle(); this.awake = names;
    for (const [s, other, w] of use) if (s !== "sit") this.keys.get(plain(s))!.shape(m, place, dt, left(s), other, w);
    const sit = use.find(([s]) => s === "sit"), looks = use.some(([s]) => faces(s)), head = one ? (looks ? this.headIn(one) : STRAIGHT) : mixAffine(this.headIn(from), this.headIn(to), u);
    if (sit) { const t = sit[1] ? this.way(`sit>${sit[1]}`) : null; gold.shape(place, dt, time, head, true, t ? { to: t, w: sit[2] } : null); gold.shapeTail(place, dt, time, sit[1] ? { to: this.way(`sit-tail>${sit[1]}`), w: sit[2] } : null); }
    else if (looks) gold.shape(place, dt, time, head, false);
    const s0 = SHADOWS[plain(from)], s1 = SHADOWS[plain(to)], f0 = left(from) ? -1 : 1, f1 = left(to) ? -1 : 1, g = this.ground.at, cx = mix(s0[0] * f0, s1[0] * f1, u), cy = mix(s0[1], s1[1], u), rx = mix(s0[2], s1[2], u) * 1.06, ry = mix(s0[3], s1[3], u) * 1.12;
    // While he is in the air his shadow stays on the floor and gets smaller.
    const high = Math.max(0, this.lift), k = place.k * (1 - 0.3 * Math.min(1, high / 160)); for (let i = 0; i < 4; i++) { g[i * 2] = place.x + place.k * cx + (i % 2 ? 1 : -1) * rx * k; g[i * 2 + 1] = place.y + high + place.k * cy + (i > 1 ? 1 : -1) * ry * k; } this.ground.send();
  }
  /** How high over the floor he is, in pixels of the stage. */
  lift = 0;

  draw() {
    const { gold, paint } = this, { from, to, u } = this.now, one = from === to;
    const tail = (s: Stand, a: number) => (s === "sit" ? a > 0 && gold.drawTail(a) : this.keys.get(plain(s))!.drawTail(a)), body = (s: Stand, a: number) => (s === "sit" ? gold.drawBody(a) : this.keys.get(plain(s))!.drawBody(a, smooth(0.35, 0.8, Math.max(this.pose.shutL, this.pose.joy))));
    if (one) { tail(from, 1); if (from === "sit") gold.drawAll(); else { body(from, 1); if (faces(from)) gold.drawHead(1); this.keys.get(plain(from))!.drawFront(1); } }
    else {
      const [a, b] = change(from, to), come = smooth(a, b, u), go = 1 - smooth(b, b + 0.12, u);
      tail(from, go); tail(to, come);
      if (go > 0) body(from, go); if (come > 0) body(to, come);
      const h = faces(from) && faces(to) ? 1 : `${from}>${to}` === "curl>wake" ? smooth(0.04, 0.22, u) : `${from}>${to}` === "wake>curl" ? smooth(0.96, 0.78, u) : faces(from) ? 1 - come : faces(to) ? come : 0;
      if (h > 0) gold.drawHead(h);
      if (go > 0) this.keys.get(plain(from))?.drawFront(go); if (come > 0) this.keys.get(plain(to))?.drawFront(come);
    }
    if (this.shade > 0) { paint.mode("under"); paint.use("shadow", { ink: [0.2, 0.09, 0.07, 0.3 * this.shade * (1 - 0.45 * Math.min(1, Math.max(0, this.lift) / 160))] }, {}, 1); this.ground.draw(); paint.mode("over"); }
  }
  settle() { this.gold.settle(); for (const k of this.keys.values()) k.settle(); }
}
