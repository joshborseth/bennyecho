/** The weather now and through the next hours. */
import { localTime } from "../clock";
import { connectionNote, emptyNote } from "./bits";
import type { Context, View } from "./context";
import { clean, el, setText, show } from "./dom";
import { degrees, skyIcon } from "./home";
import { icon, setIcon } from "./icons";

export function weather(ctx: Context): View {
  const { model } = ctx, big = el("div", "degrees"), mark = el("div", "sky"), text = el("b"), feels = el("span", "soft"), range = el("span", "soft"), hours = el("div", "hours"), note = emptyNote();
  const body = el("div", "", [el("div", "weather-now", [mark, big]), el("div", "weather-text", [text, feels, range]), hours]);
  const root = el("section", "view", [el("header", "head", [el("h1", "", ["Weather"])]), note.root, body]);
  let drawn = "";
  return {
    root,
    update() {
      const state = model.weather, now = state?.now, why = connectionNote("Weather is", state, model.connection === "online");
      note.set(now ? null : why ?? { title: "No weather yet" });
      show(body, !!now);
      if (!state || !now) return;
      const key = JSON.stringify(state);
      if (key === drawn) return;
      drawn = key;
      setText(big, degrees(now.celsius));
      setIcon(mark, skyIcon(now.sky, now.isDay));
      setText(text, clean(now.text, 60));
      setText(feels, `Feels like ${degrees(now.feelsLike)}, wind ${Math.round(now.windKmh)} km/h`);
      setText(range, state.today ? `Between ${degrees(state.today.low)} and ${degrees(state.today.high)} today` : "");
      hours.replaceChildren(...state.hours.filter((_, i) => i % 2 === 0).slice(0, 6).map((h) => {
        const at = localTime(Date.parse(h.at)).getHours();
        return el("div", "hour", [el("span", "soft", [`${at % 12 || 12} ${at < 12 ? "am" : "pm"}`]), icon(skyIcon(h.sky, h.isDay)), el("b", "", [degrees(h.celsius)]), el("span", "rain", [h.rainChance >= 20 ? `${Math.round(h.rainChance)}%` : ""])]);
      }));
    },
  };
}
