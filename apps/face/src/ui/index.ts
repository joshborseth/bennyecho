/**
 * Everything on the screen that is not Benny. This has the left; he walks along the floor and sits on whatever is free, see `room`.
 *
 * One dock, five places, nothing deeper than two taps. Who goes first when several things want the left side:
 *   1. a question that needs a yes (a ringing timer shrinks to a line under it)
 *   2. a ringing timer
 *   3. the conversation: large on the first screen, one tile above the dock on the others
 *   4. the open place, which goes back to the first screen after a while
 */
import type { DeviceMessage, HubMessage, PanelName, Tap } from "../../../../packages/protocol/src/index";
import { FLOOR, type Room } from "../benny/roam";
import { localTime } from "../clock";
import { agents } from "./agents";
import { iconButton } from "./bits";
import type { Context, Done, View, ViewName } from "./context";
import { button, el, setLabel, setText, show } from "./dom";
import { home } from "./home";
import { icon, type IconName, setIcon } from "./icons";
import { lights } from "./lights";
import { askScreen, ringScreen } from "./modal";
import { type Ask, type Connection, Model } from "./model";
import { music } from "./music";
import { type Look, settings } from "./settings";
import { speech } from "./speech";
import { Talk } from "./talk";
import { timers } from "./timers";
import { weather } from "./weather";
import "./ui.css";

export interface UiActions {
  /** Return false when it could not be sent; the screen then says so instead of pretending. */
  send(message: DeviceMessage): boolean | void;
  startListening(): void;
  stopListening(): void;
  toggleMute(): void;
  openSettings(): void;
  /** Night began or ended, so the backlight can follow. Also called once at the start. */
  onNight?(night: boolean): void;
  /** Where Benny may be without covering anything, in the 1280 x 800 of the design. */
  onRoom?(room: Room): void;
}
export interface Ui {
  receive(message: HubMessage): void;
  setConnection(state: Connection): void;
  setListening(on: boolean, level?: number): void;
  setMuted(on: boolean): void;
  setVolume(volume: number): void;
  /** The sentence being spoken right now, or null when the reply has ended. Without it, captions are paced by length. */
  setSpeaking(text: string | null): void;
  go(view: ViewName): void;
  destroy(): void;
}
export interface UiOptions { now?: () => number; look?: Look }

const DOCK: [ViewName, string, IconName][] = [["home", "Home", "home"], ["music", "Music", "music"], ["lights", "Lights", "light"], ["timers", "Timers", "timer"], ["agents", "Agents", "agent"]];
const PANELS: Partial<Record<ViewName, PanelName>> = { music: "music", lights: "lights", timers: "timers", agents: "agents" };
/** A ringing timer that nobody stops goes quiet on the screen after this. */
const RING_LIMIT = 10 * 60_000;
/** A dropped connection this short is not worth mentioning. */
const BLIP = 5000;
/** Untouched for this long, a place closes again. */
const HOMEWARD: Partial<Record<ViewName, number>> = { music: 180_000 };
const HOMEWARD_ELSE = 75_000;
const TAP_LIMIT = 55_000;
const LOOK_KEY = "benny.look";

function lookNow(d: Date): Exclude<Look, "auto"> {
  const h = d.getHours();
  return h >= 22 || h < 7 ? "night" : h >= 17 ? "evening" : "day";
}

export function mountUi(root: HTMLElement, actions: UiActions, options: UiOptions = {}): Ui {
  const clock = options.now ?? Date.now, model = new Model(clock), talk = new Talk(clock), page = document.documentElement;
  let view: ViewName = "home", listening = false, muted = false, night: boolean | null = null, touched = clock(), timeout = 0, frame = 0, gone = false;
  let look: Look = options.look ?? (() => { try { const kept = localStorage.getItem(LOOK_KEY); return kept === "day" || kept === "evening" || kept === "night" ? kept : "auto"; } catch { return "auto"; } })();
  let toast: { text: string; until: number } | null = null, loud = -1, loudUntil = 0;

  // TAPS
  const waiting = new Map<string, { settle(done: Done | null): void; timer: number }>();
  let taps = 0;
  const tap = (what: Tap) => new Promise<Done | null>((resolve) => {
    const id = `t${Date.now().toString(36)}${taps++}`;
    if (actions.send({ type: "tap", id, do: what }) === false) { say(model.connection === "online" ? "That didn't go through. Try again." : "I'm offline, so I can't do that now."); resolve(null); return; }
    const settle = (done: Done | null) => {
      const entry = waiting.get(id);
      if (!entry) return;
      clearTimeout(entry.timer);
      waiting.delete(id);
      if (done && !done.ok) say(done.message);
      resolve(done);
    };
    waiting.set(id, { settle, timer: window.setTimeout(() => { settle(null); say("That is taking too long. Try again."); }, TAP_LIMIT) });
  });
  const say = (text: string) => { toast = { text, until: clock() + 6000 }; draw(); };
  const send = (message: DeviceMessage) => {
    const sent = actions.send(message) !== false;
    if (!sent) say("That didn't go through. Try again.");
    return sent;
  };
  const stopTimer = (id: string) => {
    model.stopped.add(id);
    // Works offline: it stops here now, and the hub is told on the next welcome.
    actions.send({ type: "timer.cancel", timer: id });
    draw();
  };
  const answer = (ask: Ask, yes: boolean) => {
    // Checked against the clock and not only the screen, so a yes can never slip in after the time is up.
    if (ask.expiresAt <= model.now()) { draw(); return; }
    if (!send({ type: "answer", ask: ask.id, yes })) return;
    ask.answer = yes ? "yes" : "no";
    ask.hideAt = model.now() + 1600;
    draw();
  };

  const ctx: Context = { model, clock, tap, send, go, draw, toast: say };
  const status = () => model.denied ? { title: "The hub won't let me in", about: model.denied, good: false } : model.connection === "online" ? { title: "Connected", about: "Music, lights and agents come through the hub.", good: true } : { title: "Offline", about: "I can't reach the hub. Clock and timers still work.", good: false };
  const views: Record<ViewName, View> = {
    home: home(ctx), music: music(ctx), lights: lights(ctx), timers: timers(ctx, stopTimer), agents: agents(ctx), weather: weather(ctx),
    settings: settings(ctx, {
      muted: () => muted, toggleMute: () => actions.toggleMute(), look: () => look, openSettings: () => actions.openSettings(), status,
      setLook(next) { look = next; try { localStorage.setItem(LOOK_KEY, next); } catch { /* no storage */ } },
    }),
  };

  // AROUND THEM
  const badge = el("em"), places = DOCK.map(([name, label, mark]) => ({ name, root: button("place", label, () => go(name), [icon(mark), el("span", "", [label]), ...(name === "agents" ? [badge] : [])]) }));
  const dock = el("nav", "dock", places.map((p) => p.root));
  const mic = button("mic", "Talk to Benny", () => {
    if (listening) actions.stopListening();
    else if (talk.phase === "talking" || talk.phase === "thinking") { send({ type: "interrupt" }); talk.stop(); draw(); }
    else if (muted) actions.toggleMute();
    else actions.startListening();
  });
  const gear = iconButton("settings", "Settings", () => go(view === "settings" ? "home" : "settings"), "gear");
  const away = el("span"), offline = button("away", "Offline", () => go("settings"), [icon("offline"), away]);
  const toastWords = el("span"), toastRoot = button("toast", "Close", () => { toast = null; model.problem = null; draw(); }, [icon("alert"), toastWords]);
  const loudFill = el("i"), loudRoot = el("div", "loudness", [icon("volume"), el("div", "", [loudFill])]);
  const words = speech(), question = askScreen(answer), ringer = ringScreen(stopTimer, (id) => void tap({ what: "timer.add", timer: id, minutes: 1 }));
  const stage = el("div", "stage", [...Object.values(views).map((v) => v.root), words.root, dock, ringer.root, question.root, ringer.bar, toastRoot, loudRoot, offline, gear, mic]);
  root.classList.add("bny");
  root.append(stage);

  /** Drawn for 1280 x 800 and scaled as a whole, whatever density the WebView reports. */
  const resize = () => {
    const k = Math.min((root.clientWidth || innerWidth) / 1280, (root.clientHeight || innerHeight) / 800) || 1;
    stage.style.transform = Math.abs(k - 1) > 0.002 ? `scale(${k})` : "";
  };

  function go(next: ViewName) {
    if (next !== view) {
      const was = PANELS[view], now = PANELS[next];
      if (was) actions.send({ type: "panel.close", panel: was });
      if (now) actions.send({ type: "panel.open", panel: now });
      view = next;
      views[next].opened?.();
    } else views[next].opened?.();
    touched = clock();
    draw();
  }

  function draw() {
    if (gone || frame) return;
    // Several messages at once make one drawing.
    frame = requestAnimationFrame(() => { frame = 0; render(); });
  }

  /** On the first screen he may also climb: onto the tiles beside the clock, or onto the dock when there are none. */
  function room(free: boolean): Room {
    const tiles = views.home.root.querySelector<HTMLElement>(".now")!, top = views.home.root.offsetTop + tiles.offsetTop;
    if (!free) return FLOOR;
    return { ...FLOOR, ledge: tiles.offsetHeight > 20 ? { left: 470, right: 520, y: top + 4, s: 0.44 } : { left: 110, right: 540, y: dock.offsetTop + 4, s: 0.6 } };
  }

  function render() {
    const device = clock();
    talk.tick();
    const now = model.now(), online = model.connection === "online", d = localTime(now);
    if (model.problem && model.problem.until <= now) model.problem = null;
    if (toast && toast.until <= device) toast = null;
    for (const ask of model.asks) if (ask.answer === null && ask.expiresAt <= now) { ask.answer = "late"; ask.hideAt = now + 3500; }
    model.asks = model.asks.filter((a) => a.hideAt > now);
    const busy = listening || talk.phase !== "none", homeward = touched + (HOMEWARD[view] ?? HOMEWARD_ELSE);
    if (busy) touched = Math.max(touched, device);
    if (view !== "home" && !busy && device >= homeward) { go("home"); }

    const shown = look === "auto" ? lookNow(d) : look, dark = shown === "night";
    if (page.dataset.look !== shown) page.dataset.look = shown;
    if (dark !== night) { night = dark; actions.onNight?.(dark); }

    const live = model.liveTimers(), ringing = live.filter((t) => t.leftMs === null && t.endsAt <= now && now - t.endsAt < RING_LIMIT), ask = model.asks[0] ?? null;
    const taken = !!ask || ringing.length > 0, talking = talk.phase !== "none", large = talking && view === "home" && !taken;
    for (const name of Object.keys(views) as ViewName[]) {
      const on = name === view && !taken && !large, node = views[name].root;
      if (on) views[name].update();
      node.classList.toggle("on", on);
    }
    page.classList.toggle("bny-panel", view !== "home" && !taken);
    words.update(talk, !large);
    question.update(ask, now, !online);
    ringer.update(ringing, now, !!ask);
    show(dock, !taken);
    actions.onRoom?.(room(view === "home" && !taken && !large));
    places.forEach((p) => p.root.classList.toggle("on", p.name === view));
    const asks = online ? model.agents.filter((a) => a.status === "needs-you").length : 0;
    show(badge, asks > 0);
    setText(badge, String(asks));

    const micLook = listening ? "stop" : talk.phase === "talking" || talk.phase === "thinking" ? "stop" : muted ? "micOff" : "mic";
    setIcon(mic, micLook);
    setLabel(mic, listening ? "Stop listening" : micLook === "stop" ? "Stop talking" : muted ? "Turn the microphone on" : "Talk to Benny");
    mic.classList.toggle("live", listening);
    mic.classList.toggle("off", muted && !listening);
    gear.classList.toggle("on", view === "settings");

    const lost = !online && device - model.connectionSince >= BLIP;
    show(offline, lost || !!model.denied);
    setText(away, model.denied ? "Not allowed in" : "Offline");
    const note = toast?.text ?? model.problem?.message ?? "";
    show(toastRoot, note !== "" && !ask);
    setText(toastWords, note);
    toastRoot.classList.toggle("above", talking && !large);
    show(loudRoot, device < loudUntil);
    loudFill.style.transform = `translateX(${Math.round(Math.max(0, loud) * 100) - 100}%)`;

    // Sleep until the next thing that will look different, in step with whatever is being counted.
    const beat = ask?.expiresAt ?? ringing[0]?.endsAt ?? live.find((t) => t.leftMs === null)?.endsAt, song = view === "music" && model.music?.playing;
    const times = [
      talk.until, loudUntil, toast?.until ?? Infinity, view === "home" ? Infinity : homeward,
      device + (beat !== undefined ? (((beat - now) % 1000) + 1000) % 1000 || 1000 : 60_000 - (now % 60_000)), song ? device + 1000 - (model.musicPosition() % 1000) : Infinity,
      ...[model.problem?.until ?? Infinity, ...model.asks.map((a) => a.hideAt)].map((t) => t - now + device), online ? Infinity : model.connectionSince + BLIP,
    ].filter((t) => t > device);
    clearTimeout(timeout);
    timeout = window.setTimeout(render, Math.max(30, Math.min(60_000, Math.min(...times) - device + 8)));
  }

  const wake = () => { touched = clock(); };
  window.addEventListener("resize", resize);
  window.addEventListener("pointerdown", wake, true);
  window.addEventListener("keydown", wake, true);
  resize();
  render();

  return {
    go,
    receive(message) {
      if (message.type === "tap.done") { waiting.get(message.id)?.settle(message); draw(); return; }
      model.apply(message);
      if (message.type === "heard") talk.hear(message.text, message.final);
      if (message.type === "mood") talk.mood(message.mood);
      // The question is already on screen in large type, so he does not caption it as well.
      if (message.type === "say" && !model.asks.some((a) => a.answer === null && sameWords(message.text, a))) talk.say(message);
      if (message.type === "welcome") {
        model.stopped.forEach((timer) => actions.send({ type: "timer.cancel", timer }));
        actions.send({ type: "panel.open", panel: "weather" });
        const open = PANELS[view];
        if (open) actions.send({ type: "panel.open", panel: open });
      }
      draw();
    },
    setConnection(state) {
      const was = model.connection;
      if (state === was) return;
      model.connection = state;
      if (was === "online" || state === "online") model.connectionSince = clock();
      if (state !== "online") for (const { settle } of [...waiting.values()]) settle(null);
      draw();
    },
    setListening(on, level) {
      if (on !== listening) {
        listening = on;
        talk.listen(on);
        // Drawn at once: the screen must never lag behind the microphone.
        render();
      }
      if (on && level !== undefined) mic.style.setProperty("--level", String(Math.round(Math.max(0, Math.min(1, level)) * 100) / 100));
    },
    setMuted(on) { if (on !== muted) { muted = on; draw(); } },
    setVolume(value) {
      const next = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
      // The first call only says where the volume starts; showing it then would be noise.
      if (loud >= 0) loudUntil = clock() + 1800;
      loud = next;
      draw();
    },
    setSpeaking(text) {
      talk.speaking(text !== null && model.asks.some((a) => a.answer === null && sameWords(text, a)) ? null : text);
      draw();
    },
    destroy() {
      gone = true;
      clearTimeout(timeout);
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointerdown", wake, true);
      window.removeEventListener("keydown", wake, true);
      delete page.dataset.look;
      page.classList.remove("bny-panel");
      stage.remove();
    },
  };
}

const bare = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
function sameWords(spoken: string, ask: Ask) {
  const said = bare(spoken);
  return said.length > 0 && (bare(ask.question).includes(said) || bare(ask.detail).includes(said));
}
