/** Sideways drags for sliders and lamps. Up and down still scrolls, and a press without a move is a tap. */
export interface DragActions {
  /** Where it stands as the finger goes down, 0 to 1. */
  from(): number;
  move(value: number): void;
  /** The finger is up, or the drag was taken over by a scroll (`kept` false). */
  end(value: number, kept: boolean): void;
  tap?(): void;
}
const SLOP = 8;

export function onDrag(node: HTMLElement, actions: DragActions, options: { jump?: boolean } = {}) {
  let start: { x: number; y: number; from: number; width: number; left: number; id: number } | null = null, moving = false, value = 0;
  const at = (x: number) => {
    const s = start!;
    // A slider goes to the finger; a tile moves by as much as the finger does, so a touch never makes it jump.
    return Math.max(0, Math.min(1, options.jump ? (x - s.left) / s.width : s.from + (x - s.x) / s.width));
  };
  node.addEventListener("pointerdown", (e) => {
    if ((e.target as Element).closest("[data-own]")) return;
    const box = node.getBoundingClientRect();
    start = { x: e.clientX, y: e.clientY, from: actions.from(), width: box.width || 1, left: box.left, id: e.pointerId };
    moving = false;
    value = start.from;
  });
  node.addEventListener("pointermove", (e) => {
    if (!start || e.pointerId !== start.id) return;
    if (!moving) {
      if (Math.abs(e.clientX - start.x) < SLOP || Math.abs(e.clientX - start.x) < Math.abs(e.clientY - start.y)) return;
      moving = true;
      node.setPointerCapture(e.pointerId);
      node.classList.add("dragging");
    }
    value = at(e.clientX);
    actions.move(value);
  });
  const finish = (e: PointerEvent, kept: boolean) => {
    if (!start || e.pointerId !== start.id) return;
    if (moving) actions.end(value, kept);
    else if (kept && options.jump) { value = at(e.clientX); actions.move(value); actions.end(value, true); }
    else if (kept) actions.tap?.();
    start = null;
    moving = false;
    node.classList.remove("dragging");
  };
  node.addEventListener("pointerup", (e) => finish(e, true));
  node.addEventListener("pointercancel", (e) => finish(e, false));
}

/** Calls at most every `gap` ms while dragging, and always with the last value. */
export function throttle<T>(gap: number, run: (value: T) => void) {
  let last = 0, timer = 0;
  return (value: T, now = false) => {
    clearTimeout(timer);
    const wait = last + gap - performance.now();
    if (now || wait <= 0) { last = performance.now(); run(value); } else timer = window.setTimeout(() => { last = performance.now(); run(value); }, wait);
  };
}

export interface Slider { root: HTMLElement; set(value: number): void; enable(on: boolean): void }
/** A plain slider, 0 to 1. While a finger is on it, updates from outside wait. */
export function slider(label: string, actions: { move?(value: number): void; end(value: number): void }): Slider {
  const root = document.createElement("div"), track = document.createElement("div"), fill = document.createElement("i");
  root.className = "slider";
  root.setAttribute("role", "slider");
  root.setAttribute("aria-label", label);
  root.setAttribute("aria-valuemin", "0");
  root.setAttribute("aria-valuemax", "100");
  root.append(track);
  track.append(fill);
  let shown = -1, held = false, sentAt = -Infinity, enabled = true;
  const paint = (value: number) => {
    const next = Math.round(value * 1000) / 10;
    if (next === shown) return;
    shown = next;
    fill.style.transform = `translateX(${next - 100}%)`;
    root.setAttribute("aria-valuenow", String(Math.round(next)));
  };
  onDrag(root, {
    from: () => shown / 100,
    move: (v) => { if (!enabled) return; held = true; paint(v); actions.move?.(v); },
    end: (v) => { if (!enabled) return; held = false; sentAt = performance.now(); actions.end(v); },
  }, { jump: true });
  return {
    root,
    // The answer takes a moment; until then the old value would make the slider jump back.
    set: (value) => { if (!held && performance.now() - sentAt > 1500) paint(Math.max(0, Math.min(1, value))); },
    enable: (on) => { enabled = on; root.classList.toggle("fixed", !on); },
  };
}
