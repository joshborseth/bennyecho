/** What was heard and what he answers. Large on the first screen, one tile above the dock on the others. */
import { el, setText, show } from "./dom";
import type { Talk } from "./talk";

export function speech() {
  const heard = el("span", "soft heard"), words = el("p", "words"), dots = el("span", "dots", [el("i"), el("i"), el("i")]), root = el("section", "speech", [heard, words, dots]);
  root.setAttribute("aria-live", "polite");
  return {
    root,
    update(talk: Talk, small: boolean) {
      show(root, talk.phase !== "none");
      root.classList.toggle("small", small);
      if (talk.phase === "none") return;
      const listening = talk.phase === "listening", thinking = talk.phase === "thinking", text = listening ? talk.heard || "I'm listening" : thinking ? talk.heard : talk.caption;
      setText(heard, listening && talk.heard ? "I'm listening" : talk.phase === "talking" && talk.heard ? `“${talk.heard}”` : "");
      show(heard, heard.textContent !== "");
      setText(words, text);
      words.dataset.size = text.length < 60 ? "l" : text.length < 130 ? "m" : text.length < 260 ? "s" : "xs";
      words.classList.toggle("waiting", listening && !talk.heard);
      show(dots, thinking);
    },
  };
}
