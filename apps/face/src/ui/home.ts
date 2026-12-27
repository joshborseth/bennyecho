/** The first screen: the time, the weather, and whatever is going on right now. */
import type { Sky } from "../../../../packages/protocol/src/index";
import { localTime } from "../clock";
import { artwork, clockTime, countdown, iconButton, lines } from "./bits";
import type { Context, View } from "./context";
import { button, clean, el, setLabel, setText, show } from "./dom";
import { icon, type IconName, setIcon } from "./icons";

export function skyIcon(sky: Sky, day: boolean): IconName {
  switch (sky) {
    case "clear": return day ? "sun" : "moon";
    case "partly-cloudy": return day ? "cloudSun" : "cloudMoon";
    case "cloudy": return "cloud";
    default: return sky;
  }
}
export const degrees = (c: number) => `${Math.round(c) || 0}°`.replace("-", "−");

export function home(ctx: Context): View {
  const { model } = ctx;
  const time = el("div", "time"), date = el("div", "date"), sky = el("span"), weather = button("weather-line", "Weather", () => ctx.go("weather"), [sky]);

  const art = artwork(), song = lines();
  const play = iconButton("play", "Play", () => { const on = !model.music?.playing; if (model.music) model.apply({ type: "music", music: { ...model.music, positionMs: model.musicPosition(), playing: on } }); ctx.send({ type: "music", action: on ? "play" : "pause" }); ctx.draw(); });
  const tune = el("div", "tile", [button("open", "Open music", () => ctx.go("music"), [art.root, song.root]), play, iconButton("next", "Next song", () => ctx.send({ type: "music", action: "next" }))]);

  const cardTitle = el("b"), cardLines = el("div", "card-lines");
  const card = el("div", "tile card", [el("div", "row", [cardTitle, iconButton("close", "Close", () => { const c = model.cards.at(-1); if (c) model.apply({ type: "card.clear", id: c.id }); ctx.draw(); })]), cardLines]);

  const timerLines = lines(), timer = button("tile", "Open timers", () => ctx.go("timers"), [el("span", "dot", [icon("timer")]), timerLines.root]);
  const agentDot = el("span", "dot", [icon("agent")]), agentLines = lines(), agents = button("tile", "Open agents", () => ctx.go("agents"), [agentDot, agentLines.root]);
  const pair = el("div", "pair", [timer, agents]);

  const root = el("section", "view home", [time, date, weather, el("div", "now", [card, tune, pair])]);
  return {
    root,
    update() {
      const now = model.now(), d = localTime(now), online = model.connection === "online";
      setText(time, clockTime(d));
      setText(date, d.toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric" }));
      const w = model.weather?.now;
      show(weather, !!w);
      if (w) { setIcon(weather, skyIcon(w.sky, w.isDay)); setText(sky, `${degrees(w.celsius)} ${clean(w.text, 40)}`); }

      const note = online ? model.cards.at(-1) : undefined, music = online ? model.music : null;
      show(card, !!note);
      root.classList.toggle("noted", !!note);
      if (note) {
        setText(cardTitle, clean(note.title, 60));
        const list = (Array.isArray(note.lines) ? note.lines : []).map((l) => clean(l, 90)).filter(Boolean), shown = list.length > 5 ? [...list.slice(0, 4), `and ${list.length - 4} more`] : list;
        if (cardLines.textContent !== shown.join("")) cardLines.replaceChildren(...shown.map((l) => el("span", "", [l])));
      }
      show(tune, !!music && !note);
      if (music) {
        art.set(music.artUrl);
        song.set(clean(music.title, 80), clean(music.artist, 80));
        setIcon(play, music.playing ? "pause" : "play");
        setLabel(play, music.playing ? "Pause" : "Play");
      }

      const going = model.liveTimers(), first = going[0];
      show(timer, !!first);
      if (first) timerLines.set(countdown(model.left(first)), first.leftMs !== null ? "Paused" : (first.label || "Timer") + (going.length > 1 ? ` and ${going.length - 1} more` : ""));
      const crew = online ? model.agents : [], count = (s: string) => crew.filter((a) => a.status === s).length, asks = count("needs-you"), working = count("working"), failed = count("failed");
      show(agents, asks + working + failed > 0);
      agentDot.classList.toggle("wants", asks > 0);
      const rest = [working ? `${working} working` : "", failed ? `${failed} failed` : ""].filter(Boolean).join(", ");
      agentLines.set(asks ? `${asks} ${asks > 1 ? "questions" : "question"}` : rest, asks ? rest : "Agents");
      show(pair, !timer.hidden || !agents.hidden);
      pair.classList.toggle("one", timer.hidden !== agents.hidden);
    },
  };
}
