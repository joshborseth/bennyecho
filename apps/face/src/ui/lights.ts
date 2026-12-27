/** Lights: tap a lamp to switch it, slide sideways to dim it. */
import type { Lamp, LightsPanel, LightTarget } from "../../../../packages/protocol/src/index";
import { connectionNote, emptyNote, lines, pill } from "./bits";
import type { Context, View } from "./context";
import { button, clean, el, keyedRows, setLabel, setText, show } from "./dom";
import { onDrag, throttle } from "./drag";
import { type IconName, setIcon } from "./icons";

const LOOKS: [RegExp, IconName][] = [[/bed/i, "bed"], [/kitchen|cook|stove|counter/i, "kitchen"], [/desk|office|study/i, "desk"], [/living|couch|sofa|lounge/i, "sofa"], [/floor|hall|corner|stand/i, "floor"], [/lamp|read|night/i, "lamp"]];
const lampIcon = (name: string): IconName => LOOKS.find(([words]) => words.test(name))?.[1] ?? "light";
/** What was set by hand counts until the lamp itself says so, or this long. */
const TRUST = 4000;

export function lights(ctx: Context): View {
  const { model } = ctx;
  const mine = new Map<string, { on: boolean; brightness: number; until: number }>();
  const seen = (lamp: Lamp) => {
    const set = mine.get(lamp.name);
    if (set && set.until > ctx.clock()) return { on: set.on, brightness: set.brightness };
    return { on: lamp.on === true, brightness: lamp.brightness ?? 100 };
  };
  const expect = (names: string[], on: boolean, brightness?: number) => {
    for (const name of names) {
      const lamp = model.lights?.lamps.find((l) => l.name === name);
      if (lamp) mine.set(name, { on, brightness: brightness ?? seen(lamp).brightness, until: ctx.clock() + TRUST });
    }
    ctx.draw();
  };
  const set = (target: LightTarget, change: { on?: boolean; brightness?: number; kelvin?: number; color?: string; look?: string }, names: string[]) =>
    void ctx.tap({ what: "lights.set", target, ...change }).then((done) => { if (!done?.ok) { names.forEach((n) => mine.delete(n)); ctx.draw(); } });

  const lampRow = (lamp: Lamp) => {
    const name = lamp.name, dot = el("span", "dot"), words = lines(), fill = el("i"), root = el("div", "lamp", [fill, dot, words.root]);
    root.setAttribute("role", "switch");
    root.tabIndex = 0;
    const now = () => seen(model.lights?.lamps.find((l) => l.name === name) ?? lamp);
    const send = throttle<number>(250, (brightness) => set({ lamp: name }, brightness > 0 ? { brightness } : { on: false }, [name]));
    const toggle = () => { const on = !now().on; expect([name], on); set({ lamp: name }, { on }, [name]); };
    onDrag(root, {
      from: () => { const s = now(); return s.on ? s.brightness / 100 : 0; },
      move: (v) => { const b = Math.round(v * 100); expect([name], b > 0, b || undefined); send(b); },
      end: (v, kept) => { if (kept) send(Math.round(v * 100), true); },
      tap: toggle,
    });
    root.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); toggle(); } });
    setIcon(dot, lampIcon(name));
    setLabel(root, name);
    return { root, fill, words };
  };
  const paint = (row: ReturnType<typeof lampRow>, lamp: Lamp) => {
    const { on, brightness } = seen(lamp);
    row.root.classList.toggle("on", on);
    row.root.setAttribute("aria-checked", String(on));
    row.fill.style.transform = `translateX(${(on ? brightness : 0) - 100}%)`;
    row.words.set(clean(lamp.name, 40), lamp.on === null && !mine.has(lamp.name) ? "No answer" : on ? `${brightness}%` : "Off");
  };

  interface Group { name: string; lamps: Lamp[] }
  const groupBlock = (group: Group) => {
    const title = el("h2"), state = el("span", "soft"), grid = el("div", "grid"), names = () => model.lights?.rooms.find((r) => r.name === group.name)?.lamps ?? [];
    const flip = button("room-flip", group.name, () => { const on = !names().some((n) => { const l = model.lights?.lamps.find((x) => x.name === n); return l && seen(l).on; }); expect(names(), on); set({ room: group.name }, { on }, names()); });
    const head = el("div", "room", [title, state, flip]);
    return { root: el("div", "", [head, grid]), title, state, flip, head, rows: keyedRows<Lamp, ReturnType<typeof lampRow>>(grid, (l) => l.name, lampRow, paint) };
  };

  const all = pill("All off", () => {
    const state = model.lights, lit = state?.lamps.some((l) => seen(l).on) ?? false;
    if (!state) return;
    const names = state.lamps.map((l) => l.name);
    expect(names, !lit);
    set({ all: true }, { on: !lit }, names);
  });
  const moods = el("div", "scroll-row"), list = el("div", "rooms"), note = emptyNote();
  const groups = keyedRows<Group, ReturnType<typeof groupBlock>>(list, (g) => g.name, groupBlock, (block, group) => {
    const room = model.lights?.rooms.find((r) => r.name === group.name), lit = group.lamps.filter((l) => seen(l).on).length;
    show(block.head, group.name !== "");
    setText(block.title, clean(group.name, 40) || "Lamps");
    setText(block.state, lit ? `${lit} of ${group.lamps.length} on` : "All off");
    show(block.flip, !!room);
    setText(block.flip, lit ? "Turn off" : "Turn on");
    setLabel(block.flip, `${lit ? "Turn off" : "Turn on"} ${group.name}`);
    block.rows(group.lamps);
  });

  /** White, colours and looks go to the lamps that are on, so choosing one never lights up the whole house. */
  const paintLit = (change: { kelvin?: number; color?: string; look?: string }, able: (l: Lamp) => boolean) => {
    const state = model.lights, lit = state?.lamps.filter((l) => seen(l).on && able(l)) ?? [];
    if (!state || !lit.length) { ctx.toast("Turn on a lamp first."); return; }
    if (lit.length === state.lamps.length) set({ all: true }, change, []);
    else lit.forEach((l) => set({ lamp: l.name }, change, []));
  };
  let offered = "";
  const offer = (state: LightsPanel | null) => {
    const white = state?.all?.white, key = JSON.stringify([white && [white.min, white.max], state?.all?.color && state.colors, state?.looks]);
    if (key === offered) return;
    offered = key;
    const items: HTMLElement[] = [];
    if (white && white.max > white.min) for (const [name, k] of [["Warm", 0], ["Soft", 0.35], ["Cool", 1]] as const) items.push(pill(name, () => paintLit({ kelvin: Math.round(white.min + (white.max - white.min) * k) }, (l) => !!l.white)).root);
    for (const look of (state?.looks ?? []).slice(0, 8)) items.push(pill(clean(look, 24), () => paintLit({ look }, () => true)).root);
    if (state?.all?.color) for (const color of state.colors.filter((c) => CSS.supports("color", c)).slice(0, 10)) {
      const dot = button("swatch", color, () => paintLit({ color }, (l) => l.color));
      dot.style.backgroundColor = color;
      items.push(dot);
    }
    moods.replaceChildren(...items);
  };

  const root = el("section", "view", [el("header", "head", [el("h1", "", ["Lights"]), all.root]), moods, note.root, list]);
  return {
    root,
    update() {
      const state = model.lights, online = model.connection === "online", why = connectionNote("Lights are", state, online), lamps = why && state?.connection !== "unreachable" ? [] : state?.lamps ?? [];
      note.set(why && !lamps.length ? why : null);
      show(all.root, lamps.length > 0);
      all.set(lamps.some((l) => seen(l).on) ? "All off" : "All on");
      offer(lamps.length ? state : null);
      show(moods, moods.childElementCount > 0);
      const rooms = state?.rooms ?? [], placed = new Set(rooms.flatMap((r) => r.lamps)), byName = new Map(lamps.map((l) => [l.name, l]));
      const shown: Group[] = rooms.length > 1 ? rooms.map((r) => ({ name: r.name, lamps: r.lamps.flatMap((n) => byName.get(n) ?? []) })).filter((g) => g.lamps.length) : [];
      const loose = rooms.length > 1 ? lamps.filter((l) => !placed.has(l.name)) : lamps;
      if (loose.length) shown.push({ name: "", lamps: loose });
      groups(shown);
    },
  };
}
