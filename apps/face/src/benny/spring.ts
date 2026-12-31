/** Everything about him moves on springs, so nothing ever starts or stops dead. */
export class Spring {
  goal: number;
  v = 0;
  /** `hertz`: how fast he follows. `damping`: 1 arrives without overshooting, less swings past and comes back. */
  constructor(public x = 0, public hertz = 2, public damping = 0.8) { this.goal = x; }

  /** The exact answer for a step of `dt` seconds, so a slow frame can never make it explode. */
  step(dt: number) {
    const w = 2 * Math.PI * this.hertz, z = Math.min(0.999, this.damping), d = this.x - this.goal, wd = w * Math.sqrt(1 - z * z), e = Math.exp(-z * w * dt), c = Math.cos(wd * dt), s = Math.sin(wd * dt), b = (this.v + z * w * d) / wd;
    this.x = this.goal + e * (d * c + b * s);
    this.v = e * (this.v * c - (w * w * d + z * w * this.v) / wd * s);
    return this.x;
  }
  /** A push, such as an ear that flicks. */
  kick(v: number) { this.v += v; }
  jump(x: number) { this.x = this.goal = x; this.v = 0; }
}

export const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number) => { const u = clamp((x - a) / (b - a)); return u * u * (3 - 2 * u); };
/** Slow wandering between -1 and 1 that never repeats. */
export const drift = (t: number, seed = 0) => (Math.sin(t * 0.71 + seed * 5.1) + Math.sin(t * 1.13 + seed * 2.3 + 1.7) * 0.7 + Math.sin(t * 1.93 + seed * 7.7 + 0.4) * 0.4) / 2.1;
