/** The two things that go before everything else: a question that needs a yes, and a timer that is ringing. */
import type { Ask, RunningTimer } from "./model";
import { countdown, iconButton } from "./bits";
import { button, el, setText, show } from "./dom";
import { icon } from "./icons";

export function askScreen(answer: (ask: Ask, yes: boolean) => void) {
  let current: Ask | null = null;
  const question = el("p", "question"), detail = el("p", "soft detail"), left = el("span", "soft"), said = el("p", "answered");
  const no = button("choose", "No", () => { if (current) answer(current, false); }, [el("b", "", ["No"]), left]), yes = button("choose yes", "Yes", () => { if (current) answer(current, true); }, [icon("check"), el("b", "", ["Yes"])]);
  const buttons = el("div", "chooser", [no, yes]), root = el("section", "modal", [el("span", "soft", ["Should I?"]), question, detail, el("div", "bottom", [said, buttons])]);
  return {
    root,
    update(ask: Ask | null, now: number, offline: boolean) {
      show(root, !!ask);
      current = ask;
      if (!ask) return;
      setText(question, ask.question);
      question.dataset.size = ask.question.length < 50 ? "l" : ask.question.length < 130 ? "m" : ask.question.length < 280 ? "s" : "xs";
      setText(detail, ask.detail);
      show(detail, !!ask.detail);
      // Silence is a no, and the button says so.
      setText(left, `in ${Math.max(0, Math.ceil((ask.expiresAt - now) / 1000))} s`);
      const open = ask.answer === null;
      show(buttons, open && !offline);
      show(said, !open || offline);
      setText(said, ask.answer === "yes" ? "Yes. On it." : ask.answer === "no" ? "No. I'll leave it." : ask.answer === "late" ? "No answer, so I left it." : "I lost the connection, so I'll leave it.");
    },
  };
}

export function ringScreen(stop: (id: string) => void, more: (id: string) => void) {
  let current: RunningTimer | null = null;
  const name = el("p", "question"), over = el("p", "soft detail");
  const root = el("section", "modal ring", [el("span", "soft", ["Time's up"]), name, over, el("div", "bottom", [el("div", "chooser", [
    button("choose", "One more minute", () => { if (current) more(current.id); }, [icon("plus"), el("b", "", ["1 minute"])]), button("choose yes", "Stop", () => { if (current) stop(current.id); }, [icon("stop"), el("b", "", ["Stop"])]),
  ])])]);
  // Beside a question, the timer shrinks to one line with its button.
  const small = el("b"), bar = el("div", "ring-bar", [icon("timer"), small, iconButton("close", "Stop the timer", () => { if (current) stop(current.id); }, "filled")]);
  return {
    root, bar,
    update(ringing: RunningTimer[], now: number, asked: boolean) {
      current = ringing[0] ?? null;
      show(root, !!current && !asked);
      show(bar, !!current && asked);
      if (!current) return;
      const label = current.label || "Your timer";
      setText(name, label);
      name.dataset.size = label.length < 20 ? "l" : "m";
      setText(small, `${label} is done`);
      const since = now - current.endsAt;
      setText(over, `${since < 60_000 ? `${Math.max(1, Math.floor(since / 1000))} s` : countdown(since)} ago${ringing.length > 1 ? `, and ${ringing.length - 1} more` : ""}`);
    },
  };
}
