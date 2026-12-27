/** Pieces that several screens share. */
import { button, el, setText, webAddress } from "./dom";
import { icon, type IconName } from "./icons";
import type { Connection } from "../../../../packages/protocol/src/index";

export function iconButton(name: IconName, label: string, onPress: () => void, className = "") {
  return button(`round ${className}`.trim(), label, onPress, [icon(name)]);
}
export function pill(text: string, onPress: () => void, name?: IconName, className = "") {
  const words = el("span", "", [text]), root = button(`pill ${className}`.trim(), text, onPress, name ? [icon(name), words] : [words]);
  return { root, set(next: string) { setText(words, next); root.setAttribute("aria-label", next); } };
}

/** Two lines of text: a name, and something about it. */
export function lines() {
  const name = el("b"), about = el("span", "soft"), root = el("span", "lines", [name, about]);
  return { root, set(a: string, b: string) { setText(name, a); setText(about, b); if (about.hidden !== !b) about.hidden = !b; } };
}

/** Artwork, or a plain tile while there is none. Shown only once it has loaded. */
export function artwork(className = "") {
  const image = el("img"), root = el("span", `art ${className}`.trim(), [icon("music"), image]);
  image.alt = "";
  image.decoding = "async";
  image.hidden = true;
  let current = "";
  image.addEventListener("load", () => { image.hidden = false; });
  image.addEventListener("error", () => { image.hidden = true; });
  return {
    root,
    set(raw: unknown) {
      const url = webAddress(raw);
      if (url === current) return;
      current = url;
      image.hidden = true;
      if (url) image.src = url; else image.removeAttribute("src");
    },
  };
}

/** Says in one place why a panel is empty. */
export function emptyNote() {
  const title = el("b"), about = el("span"), root = el("div", "empty", [title, about]);
  root.hidden = true;
  return {
    root,
    set(what: { title: string; about?: string } | null) {
      root.hidden = !what;
      if (!what) return;
      setText(title, what.title);
      setText(about, what.about ?? "");
    },
  };
}
export function connectionNote(name: string, state: { connection: Connection; message?: string } | null, online: boolean) {
  if (!online) return { title: "I'm offline", about: "This comes back when I can reach the hub again." };
  if (!state) return { title: "One moment", about: "" };
  switch (state.connection) {
    case "connected": return null;
    case "not-connected": return { title: `${name} not connected`, about: state.message };
    case "signed-out": return { title: `${name} signed out`, about: state.message };
    case "unreachable": return { title: `${name} not answering`, about: state.message };
  }
}

export const clockTime = (d: Date) => `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")}`;
/** 8:24, or 1:05:09. */
export function countdown(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}
export const songTime = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
