/** The few things to set, and whether everything is connected. */
import { lines, pill } from "./bits";
import type { Context, View } from "./context";
import { button, el } from "./dom";
import { icon, setIcon } from "./icons";

export type Look = "auto" | "day" | "evening" | "night";
const LOOKS: [Look, string][] = [["auto", "By the clock"], ["day", "Day"], ["evening", "Evening"], ["night", "Night"]];

export function settings(ctx: Context, more: { muted(): boolean; toggleMute(): void; look(): Look; setLook(look: Look): void; openSettings(): void; status(): { title: string; about: string; good: boolean } }): View {
  const micDot = el("span", "dot"), micWords = lines(), mic = button("tile", "Microphone", () => { more.toggleMute(); ctx.draw(); }, [micDot, micWords.root]);
  const linkDot = el("span", "dot"), linkWords = lines(), link = el("div", "tile", [linkDot, linkWords.root]);
  const looks = LOOKS.map(([look, name]) => ({ look, pill: pill(name, () => { more.setLook(look); ctx.draw(); }) }));
  const android = button("tile", "Android settings", () => more.openSettings(), [el("span", "dot", [icon("settings")]), el("span", "lines", [el("b", "", ["Wi-Fi, Bluetooth and the rest"]), el("span", "soft", ["Opens the Android settings"])])]);
  const root = el("section", "view", [el("header", "head", [el("h1", "", ["Settings"])]), el("div", "stack", [mic, link]), el("h2", "", ["Look"]), el("div", "scroll-row", looks.map((l) => l.pill.root)), el("h2", "", ["This Echo"]), android]);
  return {
    root,
    update() {
      const off = more.muted(), s = more.status();
      setIcon(micDot, off ? "micOff" : "mic");
      micDot.classList.toggle("bad", off);
      micWords.set(off ? "Microphone is off" : "Microphone is on", off ? "I can't hear you. Tap to turn it on." : "I listen for my name. Tap to turn it off.");
      setIcon(linkDot, s.good ? "check" : "offline");
      linkDot.classList.toggle("bad", !s.good);
      linkWords.set(s.title, s.about);
      looks.forEach((l) => l.pill.root.classList.toggle("on", l.look === more.look()));
    },
  };
}
