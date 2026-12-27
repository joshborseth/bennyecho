/** Small helpers. Everything from a message goes through `clean` and `textContent`; nothing here parses HTML. */

type Child = Node | string | null;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", children: Child[] = []): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const child of children) if (child !== null) node.append(child);
  return node;
}

export function button(className: string, label: string, onPress: () => void, children: Child[] = []): HTMLButtonElement {
  const node = el("button", className, children);
  node.type = "button";
  node.setAttribute("aria-label", label);
  node.addEventListener("click", onPress);
  return node;
}

/** Control characters and the marks that can reverse the direction of nearby text. */
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g;

export function clean(text: unknown, max = 300): string {
  if (typeof text !== "string") return "";
  const tidy = text.replace(UNSAFE, " ").replace(/\s+/g, " ").trim();
  return tidy.length > max ? `${tidy.slice(0, max - 1).trimEnd()}…` : tidy;
}

/** Writes only when something changed, so an unchanged screen is never repainted. */
export function setText(node: Element, text: string) {
  if (node.textContent !== text) node.textContent = text;
}
export function setLabel(node: Element, label: string) {
  if (node.getAttribute("aria-label") !== label) node.setAttribute("aria-label", label);
}
export function setData(node: HTMLElement, name: string, value: string) {
  if (node.dataset[name] !== value) node.dataset[name] = value;
}
export function show(node: HTMLElement, on: boolean) {
  if (node.hidden === on) node.hidden = !on;
}

/** Artwork may only come from the web: no data:, blob:, file: or javascript: addresses. */
export function webAddress(raw: unknown): string {
  if (typeof raw !== "string") return "";
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch { return ""; }
}

export const calmMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Keeps one row per key, in order, reusing rows so they do not flash. */
export function keyedRows<T, R extends { root: HTMLElement }>(parent: HTMLElement, key: (item: T) => string, make: (item: T) => R, update: (row: R, item: T) => void) {
  const rows = new Map<string, R>();
  return (items: T[]) => {
    const wanted = new Set(items.map(key));
    rows.forEach((row, id) => { if (!wanted.has(id)) { row.root.remove(); rows.delete(id); } });
    items.forEach((item, i) => {
      const id = key(item);
      let row = rows.get(id);
      if (!row) { row = make(item); rows.set(id, row); }
      update(row, item);
      if (parent.children[i] !== row.root) parent.insertBefore(row.root, parent.children[i] ?? null);
    });
  };
}
