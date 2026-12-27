/** Timers: start one with a tap, pause, add a minute, stop. */
import { countdown, emptyNote, iconButton } from "./bits";
import type { Context, View } from "./context";
import { button, el, keyedRows, setLabel, setText, show } from "./dom";
import { setIcon } from "./icons";
import type { RunningTimer } from "./model";

const QUICK = [1, 3, 5, 10, 15, 20, 30, 60];

export function timers(ctx: Context, stop: (id: string) => void): View {
  const { model } = ctx, list = el("div", "stack"), note = emptyNote();
  const rows = keyedRows<RunningTimer, ReturnType<typeof make>>(list, (t) => t.id, (t) => make(t.id), (row, t) => {
    setText(row.left, countdown(model.left(t)));
    setText(row.label, (t.label || "Timer") + (t.leftMs !== null ? ", paused" : ""));
    setIcon(row.pause, t.leftMs !== null ? "play" : "pause");
    setLabel(row.pause, t.leftMs !== null ? "Go on" : "Pause");
    row.root.classList.toggle("paused", t.leftMs !== null);
  });
  function make(id: string) {
    const label = el("span", "soft"), left = el("b", "left");
    const pause = iconButton("pause", "Pause", () => { const t = model.timers.find((x) => x.id === id); if (t) void ctx.tap({ what: t.leftMs !== null ? "timer.resume" : "timer.pause", timer: id }); }, "filled");
    const more = button("round filled more", "Add a minute", () => void ctx.tap({ what: "timer.add", timer: id, minutes: 1 }), ["+1"]);
    return { root: el("div", "tile timer", [el("span", "lines", [label, left]), more, pause, iconButton("close", "Stop this timer", () => stop(id), "filled")]), label, left, pause };
  }
  const keys = el("div", "keys", QUICK.map((m) => button("key", m === 60 ? "Start 1 hour" : `Start ${m} ${m === 1 ? "minute" : "minutes"}`, () => void ctx.tap({ what: "timer.start", minutes: m }), [el("b", "", [m === 60 ? "1" : String(m)]), el("span", "soft", [m === 60 ? "hour" : "min"])])));
  const heading = el("h2", "", ["New timer"]), root = el("section", "view", [el("header", "head", [el("h1", "", ["Timers"])]), el("div", "scroll", [list, note.root, heading, keys])]);
  return {
    root,
    update() {
      const live = model.liveTimers(), online = model.connection === "online";
      rows(live);
      show(list, live.length > 0);
      root.classList.toggle("many", live.length > 2);
      note.set(online ? null : { title: "I'm offline", about: "Running timers keep going. New ones have to wait." });
      show(heading, online);
      show(keys, online);
    },
  };
}
