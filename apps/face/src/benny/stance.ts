/**
 * How he gets from one pose to another. The poses form a map: he cannot stand up out of sleep in one go, first he lifts his head, then he sits up.
 * Along the way he never jumps: he can turn round halfway when something calls him.
 */
import { clamp, mix, smooth } from "./spring";
import type { Between, Stand } from "./puppet";

/** Seconds from one pose to the next. */
const ROADS: [Stand, Stand, number][] = [["curl", "wake", 0.85], ["wake", "half", 0.62], ["half", "sit", 0.44], ["half", "lie", 0.6], ["sit", "quarter", 0.4], ["quarter", "walk", 0.3], ["walk", "stretch", 0.75], ["sit", "quarterL", 0.4], ["quarterL", "walkL", 0.3], ["walkL", "stretchL", 0.75]];
const next = new Map<Stand, { to: Stand; long: number }[]>();
for (const [a, b, long] of ROADS) for (const [x, y] of [[a, b], [b, a]] as const) next.set(x, [...(next.get(x) ?? []), { to: y, long }]);

/** The poses from one to another, without the first. */
export function way(from: Stand, to: Stand): Stand[] {
  const before = new Map<Stand, Stand | null>([[from, null]]), queue = [from];
  while (queue.length) { const s = queue.shift()!; if (s === to) break; for (const n of next.get(s) ?? []) if (!before.has(n.to)) { before.set(n.to, s); queue.push(n.to); } }
  const path: Stand[] = []; for (let s: Stand | null = to; s && s !== from; s = before.get(s) ?? null) path.unshift(s);
  return path;
}

export class Stance {
  /** The pose he is in, or comes from. */
  at: Stand; goal: Stand;
  private to: Stand | null = null; private u = 0; private pace = 0;
  /** Called when he starts, and when he arrives somewhere: `power` is how much of a landing it is. */
  onStart?: (from: Stand, to: Stand) => void; onArrive?: (at: Stand, last: boolean) => void;
  /** Slower or faster than usual: falling asleep takes its time. */
  speed = 1;
  constructor(at: Stand) { this.at = this.goal = at; }

  get resting() { return this.to === null; }
  get between(): Between { const u = this.u; return this.to ? { from: this.at, to: this.to, u: mix(u, smooth(0, 1, u), 0.62) } : { from: this.at, to: this.at, u: 0 }; }
  /** Is he there, and not on his way? */
  is(s: Stand) { return this.to === null && this.at === s; }

  update(dt: number) {
    if (this.to) {
      // The way to the goal goes back through where he came from: turn round.
      const there = this.goal === this.to ? 0 : way(this.to, this.goal).length, back = this.goal === this.at ? 0 : way(this.at, this.goal).length;
      if (back <= there && way(this.at, this.goal)[0] !== this.to) { const a = this.at; this.at = this.to; this.to = a; this.u = 1 - this.u; this.pace = -this.pace * 0.5; }
    } else {
      if (this.goal === this.at) { this.pace = 0; return; }
      this.to = way(this.at, this.goal)[0] ?? null; if (!this.to) { this.goal = this.at; return; }
      this.u = 0; this.onStart?.(this.at, this.to);
    }
    const long = next.get(this.at)!.find((n) => n.to === this.to)!.long / this.speed, last = this.to === this.goal;
    this.pace += (1 - this.pace) * Math.min(1, dt * 14);
    this.u += (Math.max(0.05, this.pace) * dt) / long;
    if (this.u >= 1) {
      const over = this.u - 1; this.at = this.to!; this.to = null; this.u = 0; this.onArrive?.(this.at, last);
      if (!last) { this.to = way(this.at, this.goal)[0] ?? null; if (this.to) { this.u = clamp(over, 0, 0.2); this.onStart?.(this.at, this.to); } } else this.pace = 0;
    }
  }
}
