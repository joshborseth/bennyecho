import { randomUUID } from "node:crypto";
import type { Timer } from "@benny/protocol";
import { log } from "./log.ts";
import type { SavedTimer, Store } from "./store.ts";

/** setTimeout can't wait longer than this in one go. */
const LONGEST_WAIT = 2 ** 31 - 1;
const MAX_TIMERS = 20;
export const MAX_TIMER_SECONDS = 7 * 24 * 3600;
/** A timer that ended while the hub was off is old news after this. */
const LATE_MS = 2 * 60_000;

/**
 * Timers use nothing but this process and its file, so they ring whatever else
 * is down. A finished one stays in the list, past its end, until it is stopped or
 * has rung long enough: that is how a screen knows to keep ringing.
 */
export class Timers {
  private readonly running = new Map<string, { timer: SavedTimer; handle: ReturnType<typeof setTimeout> | undefined }>();

  constructor(
    private readonly store: Store,
    private readonly ringMs: number,
    private readonly on: { changed: (device: string) => void; done: (timer: SavedTimer) => void },
  ) {}

  /** Picks up the timers that were running when the hub stopped. */
  resume(): void {
    for (const timer of this.store.timers()) {
      if (timer.pausedLeft === null && timer.endsAt < Date.now() - LATE_MS) this.store.deleteTimer(timer.id);
      else this.wait(timer);
    }
  }

  start(device: string, seconds: number, label: string | null): Timer {
    if (this.list(device).length >= MAX_TIMERS) throw new Error(`There are already ${MAX_TIMERS} timers running.`);
    const now = Date.now();
    const timer: SavedTimer = { id: randomUUID().slice(0, 8), device, label, startedAt: now, endsAt: now + Math.round(seconds * 1000), pausedLeft: null };
    return this.put(timer);
  }

  cancel(device: string, id: string): boolean {
    const found = this.running.get(id);
    if (found === undefined || found.timer.device !== device) return false;
    this.remove(id);
    this.on.changed(device);
    return true;
  }

  /** More time. One that is ringing starts again with just that. Null when there is no such timer, or it would get too long. */
  add(device: string, id: string, seconds: number): Timer | null {
    const timer = this.find(device, id);
    if (timer === null) return null;
    const now = Date.now();
    const more = Math.round(seconds * 1000);
    if (isRinging(timer)) return this.put({ ...timer, startedAt: now, endsAt: now + more });
    if ((timer.pausedLeft ?? timer.endsAt - now) + more > MAX_TIMER_SECONDS * 1000) return null;
    return this.put({ ...timer, endsAt: timer.endsAt + more, pausedLeft: timer.pausedLeft === null ? null : timer.pausedLeft + more });
  }

  /** Null when there is nothing to pause: no such timer, or it is ringing. */
  pause(device: string, id: string): Timer | null {
    const timer = this.find(device, id);
    if (timer === null || isRinging(timer)) return null;
    return timer.pausedLeft === null ? this.put({ ...timer, pausedLeft: timer.endsAt - Date.now() }) : toTimer(timer);
  }

  unpause(device: string, id: string): Timer | null {
    const timer = this.find(device, id);
    if (timer === null) return null;
    if (timer.pausedLeft === null) return toTimer(timer);
    // Both ends move, so it is still as long as it was.
    const pausedFor = Date.now() + timer.pausedLeft - timer.endsAt;
    return this.put({ ...timer, startedAt: timer.startedAt + pausedFor, endsAt: timer.endsAt + pausedFor, pausedLeft: null });
  }

  list(device: string): Timer[] {
    return this.of(device).map(toTimer);
  }

  /** Stops every timer that is ringing on this device, and says whether any was. */
  hush(device: string): boolean {
    const ringing = this.of(device).filter(isRinging);
    ringing.forEach((timer) => this.remove(timer.id));
    if (ringing.length > 0) this.on.changed(device);
    return ringing.length > 0;
  }

  stop(): void {
    for (const { handle } of this.running.values()) clearTimeout(handle);
    this.running.clear();
  }

  private find(device: string, id: string): SavedTimer | null {
    const timer = this.running.get(id)?.timer;
    return timer === undefined || timer.device !== device ? null : timer;
  }

  /** Keeps a new or changed timer, and starts waiting for it. */
  private put(timer: SavedTimer): Timer {
    clearTimeout(this.running.get(timer.id)?.handle);
    this.store.saveTimer(timer);
    this.wait(timer);
    this.on.changed(timer.device);
    return toTimer(timer);
  }

  private wait(timer: SavedTimer): void {
    if (timer.pausedLeft !== null) return void this.running.set(timer.id, { timer, handle: undefined });
    const left = timer.endsAt - Date.now();
    const handle = setTimeout(
      () => {
        if (timer.endsAt > Date.now()) return this.wait(timer);
        this.ring(timer);
      },
      Math.min(Math.max(left, 0), LONGEST_WAIT),
    );
    this.running.set(timer.id, { timer, handle });
  }

  private ring(timer: SavedTimer): void {
    log.info("timer.done", { timer: timer.id, device: timer.device });
    // Off the disk already, so a restart can't ring it twice.
    this.store.deleteTimer(timer.id);
    const handle = setTimeout(() => {
      this.remove(timer.id);
      this.on.changed(timer.device);
    }, this.ringMs);
    this.running.set(timer.id, { timer, handle });
    this.on.done(timer);
  }

  private of(device: string): SavedTimer[] {
    return [...this.running.values()]
      .map(({ timer }) => timer)
      .filter((timer) => timer.device === device)
      .sort((a, b) => overAt(a) - overAt(b));
  }

  private remove(id: string): void {
    clearTimeout(this.running.get(id)?.handle);
    this.running.delete(id);
    this.store.deleteTimer(id);
  }
}

const isRinging = (timer: SavedTimer): boolean => timer.pausedLeft === null && timer.endsAt <= Date.now();
/** For a paused one: when it would be over if it went on now. */
const overAt = (timer: SavedTimer): number => (timer.pausedLeft === null ? timer.endsAt : Date.now() + timer.pausedLeft);

const toTimer = (timer: SavedTimer): Timer => ({
  id: timer.id,
  ...(timer.label === null ? {} : { label: timer.label }),
  startedAt: new Date(timer.startedAt + overAt(timer) - timer.endsAt).toISOString(),
  endsAt: new Date(overAt(timer)).toISOString(),
  ...(timer.pausedLeft === null ? {} : { pausedLeftMs: timer.pausedLeft }),
});
