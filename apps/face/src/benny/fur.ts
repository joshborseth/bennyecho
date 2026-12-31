/** Fur, ears and tail tips do not move with him, they come after him. Every point of a mesh hangs on its own small spring. */
export class Fur {
  private x: Float32Array;
  private y: Float32Array;
  private vx: Float32Array;
  private vy: Float32Array;
  private fresh: Uint8Array;
  /** Where each point is in the waves of the air. */
  private wave: Float32Array;
  /** `loose`: 0 is skin, 1 is the tip of a long tuft. */
  constructor(private loose: Float32Array, private hertz = 2.3, private damping = 0.34) {
    const n = loose.length;
    this.x = new Float32Array(n); this.y = new Float32Array(n); this.vx = new Float32Array(n); this.vy = new Float32Array(n); this.fresh = new Uint8Array(n).fill(1); this.wave = new Float32Array(n * 6);
  }
  /** `on`: leave out points that are 0 there; they start afresh when they come back. Changes `at` (x, y, x, y, ..) from where the drawing says each point is to where it swings. */
  swing(at: Float32Array, dt: number, time: number, wind = 1, on?: Uint8Array | null) {
    const { loose, x, y, vx, vy, fresh, wave } = this, n = loose.length, jump = dt > 0.25;
    const steps = Math.max(1, Math.ceil(dt * 90)), h = dt / steps, s1 = Math.sin(time * 1.55), c1 = Math.cos(time * 1.55), s2 = Math.sin(time * 2.9), c2 = Math.cos(time * 2.9), s3 = Math.sin(time * 1.9), c3 = Math.cos(time * 1.9);
    for (let i = 0; i < n; i++) {
      const l = loose[i];
      if (l < 0.02) continue;
      if (on && !on[i]) { fresh[i] = 1; continue; }
      if (fresh[i] || jump) { x[i] = at[i * 2]; y[i] = at[i * 2 + 1]; vx[i] = vy[i] = 0; fresh[i] = 0; const a = x[i] * 0.008 - y[i] * 0.031, b = y[i] * 0.06, c = x[i] * 0.03, o = i * 6; wave[o] = Math.cos(a); wave[o + 1] = Math.sin(a); wave[o + 2] = Math.cos(b); wave[o + 3] = Math.sin(b); wave[o + 4] = Math.cos(c); wave[o + 5] = Math.sin(c); }
      // Longer tufts are slower.
      const w = 2 * Math.PI * this.hertz * (1.5 - 0.62 * l), k = w * w, c = 2 * this.damping * w, gx = at[i * 2], gy = at[i * 2 + 1];
      let px = x[i], py = y[i], qx = vx[i], qy = vy[i];
      for (let s = 0; s < steps; s++) { qx += (k * (gx - px) - c * qx) * h; qy += (k * (gy - py) - c * qy) * h; px += qx * h; py += qy * h; }
      x[i] = px; y[i] = py; vx[i] = qx; vy[i] = qy;
      let dx = (px - gx) * l, dy = (py - gy) * l;
      // Never further than a tuft is long.
      const far = Math.sqrt(dx * dx + dy * dy), most = 16 * l;
      if (far > most) { const f = (most * (2 - most / far)) / far; dx *= f; dy *= f; }
      // The air is never quite still either.
      const air = wind * l * l, o = i * 6;
      at[i * 2] = gx + dx + air * (0.9 * (s1 * wave[o] + c1 * wave[o + 1]) + 0.45 * (s2 * wave[o + 2] + c2 * wave[o + 3]));
      at[i * 2 + 1] = gy + dy + air * 0.4 * (s3 * wave[o + 4] + c3 * wave[o + 5]);
    }
  }
  /** He is somewhere else now, for example after a cut. */
  settle() { this.fresh.fill(1); }
}
