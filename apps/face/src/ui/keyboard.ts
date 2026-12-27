/** Letters across the whole width of the screen. The Android keyboard would push the page around, and this one matches. */
import { button, el, setText } from "./dom";
import { icon } from "./icons";

const ROWS = ["1234567890", "qwertyuiop", "asdfghjkl'", "zxcvbnm&-."];

export function keyboard(actions: { change(text: string): void; done(text: string): void }) {
  let text = "";
  const field = el("div", "typed"), put = (next: string) => { text = next.slice(0, 80); setText(field, text); field.classList.toggle("blank", !text); actions.change(text); };
  const letters = ROWS.map((row) => el("div", "letters", [...row].map((c) => button("letter", c, () => put(text + c), [c]))));
  const last = el("div", "letters", [
    button("letter wide", "Clear", () => put(""), ["Clear"]),
    button("letter space", "Space", () => { if (text && !text.endsWith(" ")) put(`${text} `); }, ["Space"]),
    button("letter wide", "Delete", () => put(text.slice(0, -1)), [icon("erase")]),
    button("letter wide go", "Search", () => actions.done(text.trim()), [icon("search"), "Search"]),
  ]);
  const root = el("div", "keyboard", [...letters, last]);
  root.hidden = true;
  return { root, field, open() { put(""); root.hidden = false; }, close() { root.hidden = true; }, press(key: string) { if (key === "Backspace") put(text.slice(0, -1)); else if (key === "Enter") actions.done(text.trim()); else if (key.length === 1) put(text + key); } };
}
