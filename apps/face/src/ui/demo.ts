/**
 * Shows the interface in every state, with a made-up home behind it. `ui.html` opens the first screen with everything working;
 * `ui.html?state=ask` opens one state, and left and right move between them. `&still` stops the clock for a picture.
 */
import type { HubMessage } from "../../../../packages/protocol/src/index";
import type { ViewName } from "./context";
import { DemoHome } from "./demo-home";
import { mountUi, type Ui } from "./index";
import type { Look } from "./settings";

interface Demo { at?: string; look?: Look; view?: ViewName; play?(ui: Ui, home: DemoHome, tools: Tools): void }
interface Tools { /** Pretend someone is speaking. */ speak(): void; pass(seconds: number): void; click(label: string, ...more: string[]): void }

const say = (text: string, last = true): HubMessage => ({ type: "say", turn: "t1", seq: 0, text, audio: false, last });
const busy = (_: Ui, home: DemoHome) => { home.music = home.song(); home.timers = [home.timer("Pasta", 544)]; home.agents = home.crew(); home.tell(); };
const ask = (home: DemoHome, seconds = 30, over = {}): HubMessage => ({ type: "ask", ask: "q1", question: "Restart the backup on the server?", detail: "It clears 40 GB of old snapshots first.", expiresAt: home.when(seconds), ...over });
const LONG = "The backup on the server stopped at ten past three because the disk was full, so I kept the last good copy, paused tonight's run, and left you a list of the twelve oldest snapshots that look safe to clear.";

const STATES: Record<string, Demo> = {
  home: { play: busy },
  quiet: {},
  "home-day": { at: "10:08", play: busy },
  "home-night": { at: "23:42", play: busy },
  "home-timer": { play(_, h) { h.timers = [h.timer("Laundry", 3921), h.timer("", 95)]; h.tell(); } },
  "home-list": { play(ui, h) { busy(ui, h); ui.receive({ type: "card", card: { id: "c1", title: "Shopping", lines: ["Oat milk", "Lemons", "Salmon, the good one", "Bin bags", "Coffee", "Cat litter", "Batteries"] } }); } },
  music: { view: "music", play: busy },
  "music-day": { at: "10:08", view: "music", play: busy },
  "music-long": { view: "music", play(_, h) { h.music = h.song(0, { title: "The Rise and Fall of Ziggy Stardust and the Spiders from Mars (2012 Remaster)", artist: "David Bowie & The Spiders from Mars", artUrl: "javascript:alert(1)", playing: false }); h.tell(); } },
  "music-nothing": { view: "music" },
  "music-outputs": { view: "music", play(ui, h, t) { busy(ui, h); t.click("Living room TV"); } },
  "music-playlists": { view: "music", play(ui, h, t) { busy(ui, h); t.click("Playlists"); } },
  "music-album": { view: "music", play(ui, h, t) { busy(ui, h); t.click("Playlists", "Late night"); } },
  "music-search": { view: "music", play(ui, h, t) { busy(ui, h); t.click("Search", "n", "i", "c", "k"); } },
  "music-found": { view: "music", play(ui, h, t) { busy(ui, h); t.click("Search", "n", "i", "c", "k", "Search"); } },
  "music-next": { view: "music", play(ui, h, t) { busy(ui, h); t.click("Up next"); } },
  "music-signed-out": { view: "music", play(_, h) { h.connection = "signed-out"; h.tell(); } },
  lights: { view: "lights" },
  "lights-day": { at: "10:08", view: "lights" },
  "lights-none": { view: "lights", play(_, h) { h.connection = "not-connected"; h.tell(); } },
  timers: { view: "timers", play(_, h) { h.timers = [h.timer("Pasta", 544)]; h.tell(); } },
  "timers-many": { view: "timers", play(_, h) { h.timers = [h.timer("Pasta", 544), h.timer("Laundry", 3921), h.timer("Eggs", 200, true)]; h.tell(); } },
  "timers-none": { view: "timers" },
  agents: { view: "agents", play: busy },
  "agents-day": { at: "10:08", view: "agents", play: busy },
  "agent-asks": { view: "agents", play(ui, h, t) { busy(ui, h); t.click("Offline playlists"); } },
  "agent-works": { view: "agents", play(ui, h, t) { busy(ui, h); t.click("Lock screen widgets"); } },
  weather: { view: "weather" },
  "weather-day": { at: "10:08", view: "weather" },
  settings: { view: "settings" },
  listening: { play(ui, h, t) { busy(ui, h); ui.setListening(true); t.speak(); } },
  "listening-words": { play(ui, _, t) { ui.setListening(true); t.speak(); ui.receive({ type: "heard", turn: "t1", text: "set a timer for the pasta, nine", final: false }); } },
  thinking: { play(ui) { ui.setListening(true); ui.receive({ type: "heard", turn: "t1", text: "Set a timer for the pasta, nine minutes", final: true }); ui.setListening(false); } },
  talking: { play(ui) { ui.receive(say("Nine minutes for the pasta. I'll shout.")); } },
  "talking-long": { play(ui) { ui.receive(say(LONG)); } },
  "talking-too-long": { play(ui) { ui.receive(say(`${LONG} ${LONG} ${LONG}`)); } },
  "talking-in-lights": { view: "lights", play(ui) { ui.receive(say("The kitchen is at forty percent.")); } },
  "talking-day": { at: "10:08", play(ui) { ui.receive(say("Nine minutes for the pasta. I'll shout.")); } },
  ask: { play(ui, h, t) { ui.receive(ask(h)); t.pass(11); } },
  "ask-day": { at: "10:08", play(ui, h, t) { ui.receive(ask(h)); t.pass(11); } },
  "ask-long": { play(ui, h, t) { ui.receive(ask(h, 45, { question: "Start an agent to move every Joshify playlist, download and listening history to the new database tonight?", detail: "It runs for about two hours, and music stops working while it copies." })); t.pass(4); } },
  "ask-longest": { play(ui, h, t) { ui.receive(ask(h, 60, { question: `${"Tell the agent working on the lock screen: keep the clock where it is, line the widgets up under it, use the same corner size as the music card, and do not change the wallpaper. ".repeat(3).slice(0, 470)} Send it?`, detail: undefined })); t.pass(4); } },
  "ask-listening": { play(ui, h, t) { busy(ui, h); ui.receive(ask(h)); ui.setListening(true); t.speak(); t.pass(19); } },
  "ask-too-late": { play(ui, h, t) { ui.receive(ask(h, 5)); t.pass(6); } },
  ringing: { play(_, h) { h.timers = [h.timer("Pasta", -7), h.timer("Laundry", 3921)]; h.tell(); } },
  "ringing-and-ask": { play(ui, h, t) { h.timers = [h.timer("Pasta", -7)]; h.tell(); ui.receive(ask(h)); t.pass(3); } },
  problem: { play(ui, h) { busy(ui, h); ui.receive({ type: "problem", message: "I couldn't reach the living room TV." }); } },
  offline: { play(ui, h, t) { busy(ui, h); ui.setConnection("offline"); t.pass(8); } },
  "offline-music": { view: "music", play(ui, h, t) { busy(ui, h); ui.setConnection("offline"); t.pass(8); } },
  denied: { view: "settings", play(ui) { ui.receive({ type: "denied", reason: "The device token was turned off." }); } },
  muted: { play(ui, h) { busy(ui, h); ui.setMuted(true); } },
  volume: { play(ui, h) { busy(ui, h); ui.setVolume(0.5); ui.setVolume(0.6); } },
};

const root = document.getElementById("ui") as HTMLElement, names = Object.keys(STATES);
const query = new URLSearchParams(location.search), still = query.has("still");
let stop = () => {};
if (still) document.head.append(Object.assign(document.createElement("style"), { textContent: "#backdrop i { transition: none !important; }" }));

function open(name: string) {
  stop();
  const demo = STATES[name] ?? STATES.home, start = Date.now(), [h, m] = (demo.at ?? "18:24").split(":").map(Number), base = new Date(2026, 11, 26, h, m, 12).getTime();
  let skipped = 0, speech = 0, gone = false, muted = name === "muted";
  const now = () => base + (still ? Math.min(400, Date.now() - start) : Date.now() - start) + skipped;
  const ui = mountUi(root, {
    send(message) { console.info("send", JSON.stringify(message)); home.hear(message); return true; },
    startListening() { ui.setListening(true); },
    stopListening() { clearInterval(speech); ui.setListening(false); },
    toggleMute() { muted = !muted; ui.setMuted(muted); },
    openSettings() { console.info("settings"); },
  }, { now, look: (query.get("look") as Look | null) ?? demo.look ?? "auto" });
  const home = new DemoHome(now, (message) => { if (!gone) ui.receive(message); });
  ui.setConnection("online");
  ui.receive({ type: "welcome", name: "Echo", now: new Date(now()).toISOString() });
  if (demo.view) ui.go(demo.view);
  demo.play?.(ui, home, {
    pass(s) { skipped += s * 1000; window.dispatchEvent(new Event("resize")); },
    speak() { let i = 0; speech = window.setInterval(() => { i++; ui.setListening(true, Math.abs(Math.sin(i / 2.3) * Math.sin(i / 7))); }, 100); },
    click(...labels) {
      void (async () => {
        for (const label of labels) {
          const look = () => [...root.querySelectorAll<HTMLElement>("button")].find((b) => b.offsetParent && getComputedStyle(b).visibility === "visible" && (b.getAttribute("aria-label") ?? "").toLowerCase().startsWith(label.toLowerCase()) && (label.length > 1 || b.getAttribute("aria-label")!.length === 1));
          let found = look();
          for (let i = 0; i < 15 && !found; i++) { await new Promise((r) => setTimeout(r, 100)); found = look(); }
          if (found) found.click(); else console.error(`no button called ${label}`);
        }
      })();
    },
  });
  stop = () => { gone = true; clearInterval(speech); ui.destroy(); };
  document.title = `${name} · Benny's interface`;
}

let at = Math.max(0, names.indexOf(query.get("state") ?? ""));
const step = (by: number) => { at = (at + by + names.length) % names.length; open(names[at]); };
open(names[at]);
window.addEventListener("keydown", (e) => { if (e.key === "ArrowRight") step(1); if (e.key === "ArrowLeft") step(-1); });
Object.assign(window, { demoStates: names });
void document.fonts.ready.then(() => { document.body.dataset.ready = "yes"; });
