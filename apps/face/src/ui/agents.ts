/** Agents in T3 Code: who is working, who has a question, and what they said. */
import type { AgentCard, AgentReading } from "../../../../packages/protocol/src/index";
import { connectionNote, emptyNote, iconButton, lines, pill } from "./bits";
import type { Context, View } from "./context";
import { button, clean, el, keyedRows, setLabel, setText, show } from "./dom";
import { icon, setIcon } from "./icons";

const STATUS: Record<AgentCard["status"], string> = { "needs-you": "Has a question", working: "Working", done: "Done", failed: "Failed" };

export function agents(ctx: Context): View {
  const { model } = ctx;
  let reading: { id: string; title: string; text: AgentReading | null; error: string } | null = null, drawn: unknown = null;
  const read = async (card: AgentCard) => {
    const mine = reading = { id: card.id, title: card.title, text: null as AgentReading | null, error: "" };
    ctx.draw();
    const done = await ctx.tap({ what: "agent.read", agent: card.id });
    if (done?.ok && done.agent) mine.text = done.agent; else mine.error = done && !done.ok ? done.message : "That didn't load.";
    ctx.draw();
  };
  const list = el("div", "stack"), note = emptyNote();
  const rows = keyedRows<AgentCard, { root: HTMLElement; dot: HTMLElement; words: ReturnType<typeof lines>; card: AgentCard }>(list, (a) => a.id, (a) => {
    const dot = el("span", "dot"), words = lines(), made = { root: button("tile agent", a.title, () => void read(made.card), [dot, words.root, icon("right", "go")]), dot, words, card: a };
    return made;
  }, (r, a) => {
    r.card = a;
    setIcon(r.dot, a.status === "done" ? "check" : a.status === "failed" ? "alert" : "agent");
    r.dot.className = `dot ${a.status === "needs-you" ? "wants" : a.status === "failed" ? "bad" : ""}`.trim();
    r.words.set(clean(a.title, 80), clean(a.summary, 120) || STATUS[a.status]);
    setLabel(r.root, `${a.title}: ${STATUS[a.status]}`);
    r.root.classList.toggle("quiet", a.status === "done");
  });
  const overview = el("div", "listing", [el("header", "head", [el("h1", "", ["Agents"])]), el("div", "scroll", [note.root, list])]);

  const title = el("h1"), said = el("p", "said"), asks = el("div", "asks"), state = el("span", "soft"), detailNote = emptyNote();
  const stop = pill("Stop this agent", () => { if (reading) void ctx.tap({ what: "agent.stop", agent: reading.id }); }, "stop");
  const detail = el("div", "listing", [el("header", "head small", [iconButton("left", "Back", () => { reading = null; ctx.draw(); }, "filled"), title]), state, el("div", "scroll", [detailNote.root, said, asks]), stop.root]);
  const root = el("section", "view", [overview, detail]);
  return {
    root,
    opened() { reading = null; },
    update() {
      const online = model.connection === "online", why = connectionNote("T3 Code is", model.agentsPanel, online);
      if (reading && !online) reading = null;
      show(overview, !reading);
      show(detail, !!reading);
      if (reading) {
        const card = model.agents.find((a) => a.id === reading!.id), r = reading.text, status = card?.status ?? r?.status;
        setText(title, clean(reading.title, 70));
        setText(state, [status ? STATUS[status] : "", clean(card?.project ?? r?.project, 40)].filter(Boolean).join(" in "));
        show(stop.root, status === "working");
        detailNote.set(r ? null : reading.error ? { title: "That didn't work", about: reading.error } : { title: "Reading…" });
        if (drawn === (r ?? reading.id)) return;
        drawn = r ?? reading.id;
        setText(said, r ? clean(r.text, 1500) : "");
        const one = r?.questions.length === 1 && !r.onlyInT3;
        asks.replaceChildren(...(r?.questions ?? []).map((q) => el("div", "asked", [el("b", "", [clean(q.text, 400)]), el("div", "answers", one ? q.choices.slice(0, 6).map((c) => button("answer", c, () => void ctx.tap({ what: "agent.answer", agent: r!.id, text: c }), [clean(c, 80)])) : [])])),
          ...(r?.onlyInT3 ? [el("span", "soft", [clean(r.onlyInT3, 200)])] : r?.questions.some((q) => q.ownWords) ? [el("span", "soft", ["To answer in your own words, tell me what to say."])] : []));
        return;
      }
      drawn = null;
      const crew = online ? model.sortedAgents() : [];
      note.set(why && !crew.length ? why : crew.length ? null : { title: "No agents running", about: "When one starts, or needs an answer, it shows up here." });
      rows(crew);
    },
  };
}
