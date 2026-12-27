/** A made-up home that answers the way the hub does, so every button on the demo page does something. */
import type { AgentCard, AgentReading, DeviceMessage, HubMessage, Lamp, LightRoom, LightsPanel, Music, MusicItem, MusicPanel, PanelName, Timer } from "../../../../packages/protocol/src/index";

// Built from the page address, because artwork must be a web address; Vite would turn an import into a data: one.
const art = `${location.origin}/src/ui/demo-art.svg`;
const SONGS: [string, string, number][] = [["Harvest Moon", "Neil Young", 303], ["Pink Moon", "Nick Drake", 124], ["Northern Sky", "Nick Drake", 227], ["Vienna", "Billy Joel", 214], ["Dreams", "Fleetwood Mac", 257], ["Landslide", "Fleetwood Mac", 199], ["The Night We Met", "Lord Huron", 208], ["Holocene", "Bon Iver", 337]];
const PLACES: Record<string, string[]> = { "Living room": ["Sofa lamp", "Ceiling", "TV strip"], Kitchen: ["Counter", "Island"], Bedroom: ["Bedside"] };

export class DemoHome {
  music: Music | null = null;
  timers: Timer[] = [];
  agents: AgentCard[] = [];
  connection: MusicPanel["connection"] = "connected";
  output: "tv" | "echo" = "tv";
  volume = 35;
  lamps: Lamp[] = Object.values(PLACES).flat().map((name, i) => ({ name, on: i < 3 || i === 4, brightness: [70, 100, 40, 80, 55, 30][i], color: i !== 1, white: { min: 2200, max: 6500, now: 2700 } }));
  private open = new Set<PanelName>();

  constructor(private now: () => number, private say: (message: HubMessage) => void) {}

  when(seconds: number) { return new Date(this.now() + seconds * 1000).toISOString(); }
  timer(label: string, seconds: number, paused = false): Timer { const id = `d${this.timers.length + 1}${label}`; return { id, label, startedAt: this.when(-60), endsAt: this.when(seconds), ...(paused ? { pausedLeftMs: seconds * 1000 } : {}) }; }
  song(index = 0, over: Partial<Music> = {}): Music { const [title, artist, s] = SONGS[index % SONGS.length]; return { title, artist, artUrl: art, playing: true, where: this.output === "tv" ? "Living room TV" : "Echo", positionMs: 131_000 % (s * 1000), durationMs: s * 1000, ...over }; }
  crew(): AgentCard[] {
    const a = (id: string, status: AgentCard["status"], title: string, project: string, summary: string): AgentCard => ({ id, status, title, project, summary, updatedAt: this.when(-600) });
    return [
      a("b", "needs-you", "Offline playlists", "Joshify", "Keep downloads for 30 days, or forever?"), a("a", "working", "Lock screen widgets", "JoshOS", "Lining up the clock with the widgets."),
      a("e", "working", "Benny's fur", "BennyOS", "Painting the stripes on his back."), a("d", "failed", "Nightly backup", "Server", "The disk was full, so nothing was saved."), a("c", "done", "Wake word", "BennyOS", "Merged. He answers to his name now."),
    ];
  }
  tell() {
    this.say({ type: "timers", timers: this.timers });
    this.say({ type: "agents", agents: this.agents });
    this.say({ type: "music", music: this.music });
    this.open.forEach((p) => this.panel(p));
  }

  hear(message: DeviceMessage) {
    if (message.type === "panel.open") { this.open.add(message.panel); this.panel(message.panel); }
    if (message.type === "panel.close") this.open.delete(message.panel);
    if (message.type === "timer.cancel") { this.timers = this.timers.filter((t) => t.id !== message.timer); this.tell(); }
    if (message.type === "music") this.control(message.action);
    if (message.type === "answer") setTimeout(() => this.say({ type: "ask.closed", ask: message.ask }), 100);
    if (message.type === "tap") setTimeout(() => {
      const extra = this.tap(message.do);
      this.say(typeof extra === "string" ? { type: "tap.done", id: message.id, ok: false, message: extra } : { type: "tap.done", id: message.id, ok: true, ...extra });
      this.tell();
    }, 120);
  }

  private control(action: string) {
    if (!this.music) return;
    if (action === "play" || action === "pause") this.music = { ...this.music, playing: action === "play" };
    else this.music = this.song(SONGS.findIndex(([t]) => t === this.music?.title) + (action === "next" ? 1 : SONGS.length - 1), { positionMs: 0 });
    this.tell();
  }
  private tap(t: Extract<DeviceMessage, { type: "tap" }>["do"]): { list?: { title: string; items: MusicItem[] }; agent?: AgentReading } | string {
    const songs = SONGS.map(([title, detail, s], i): MusicItem => ({ kind: "song", id: `s${i}`, title, detail, artUrl: art, durationMs: s * 1000 }));
    const timer = "timer" in t ? this.timers.find((x) => x.id === t.timer) : undefined, left = timer ? (timer.pausedLeftMs ?? Date.parse(timer.endsAt) - this.now()) : 0;
    const change = (next: Timer | null) => { this.timers = this.timers.flatMap((x) => (x === timer ? (next ? [next] : []) : [x])); };
    switch (t.what) {
      case "music.search": {
        const q = t.query.toLowerCase(), found = songs.filter((s) => `${s.title} ${s.detail}`.toLowerCase().includes(q));
        return { list: { title: t.query, items: found.length ? [...found, { kind: "artist", id: "ar", title: found[0].detail!, detail: "Artist" }] : [] } };
      }
      case "music.browse": return { list: { title: t.list, items: t.list === "playlists" ? [["Cooking", "42 songs"], ["Late night", "87 songs"], ["Snow day", "31 songs"], ["Gym", "120 songs"]].map(([title, detail], i) => ({ kind: "my-playlist", id: `p${i}`, title, detail })) : songs } };
      case "music.look": return { list: { title: "", items: songs.slice(1, 7) } };
      case "music.play": this.music = this.song(Number(/^s(\d)$/.exec(t.item.id)?.[1] ?? 1), { positionMs: 0 }); if (t.on) this.output = t.on; return {};
      case "music.control": this.control(t.action); return {};
      case "music.seek": if (this.music) this.music = { ...this.music, positionMs: t.positionMs }; return {};
      case "music.volume": this.volume = t.percent; return {};
      case "music.moveTo": this.output = t.output; if (this.music) this.music = { ...this.music, where: t.output === "tv" ? "Living room TV" : "Echo" }; return {};
      case "music.skipTo": this.music = this.song(Number(t.entry), { positionMs: 0 }); return {};
      case "lights.set": {
        const { target } = t, hit = (l: Lamp) => "all" in target || ("lamp" in target ? l.name === target.lamp : PLACES[target.room]?.includes(l.name));
        this.lamps = this.lamps.map((l) => !hit(l) ? l : t.on === false ? { ...l, on: false } : { ...l, on: true, brightness: t.brightness ?? l.brightness, white: l.white && { ...l.white, now: t.kelvin ?? (t.color ? null : l.white.now) } });
        return {};
      }
      case "timer.start": this.timers = [...this.timers, this.timer(t.label ?? "", t.minutes * 60)]; return {};
      case "timer.cancel": change(null); return {};
      case "timer.pause": if (timer) change({ ...timer, pausedLeftMs: left }); return {};
      case "timer.resume": if (timer) change({ ...timer, pausedLeftMs: undefined, endsAt: this.when(left / 1000) }); return {};
      case "timer.add": if (timer) change({ ...timer, pausedLeftMs: timer.pausedLeftMs === undefined ? undefined : left + t.minutes * 60_000, endsAt: this.when(Math.max(0, left / 1000) + t.minutes * 60) }); return {};
      case "agent.read": {
        const a = this.agents.find((x) => x.id === t.agent);
        if (!a) return "That one is gone.";
        const asks = a.status === "needs-you";
        return { agent: { id: a.id, title: a.title, project: a.project, status: a.status, text: asks ? "Downloads work, and they survive a restart. Before I finish I need to know what happens to songs nobody has played for a while: they can be cleared after 30 days, which keeps the phone tidy, or stay until you remove them yourself." : `${a.summary} Everything else is as you left it.`, questions: asks ? [{ text: a.summary!, choices: ["Clear after 30 days", "Keep them forever"], ownWords: true }] : [] } };
      }
      case "agent.answer": this.ask(`Tell Offline playlists: ${t.text}?`); return {};
      case "agent.stop": this.ask("Stop this agent?"); return {};
    }
  }
  private ask(question: string) { this.say({ type: "ask", ask: `q${this.now()}`, question, expiresAt: this.when(30) }); }

  private panel(name: PanelName) {
    const connection = this.connection, message = connection === "connected" ? undefined : "Sign in on the server first.";
    switch (name) {
      case "music": this.say({ type: "panel", panel: "music", state: {
        connection, message, now: this.music, volume: this.volume, can: { seek: true, skipTo: true },
        outputs: [{ id: "tv", name: "Living room TV", active: !!this.music && this.output === "tv", power: "off" }, { id: "echo", name: "This Echo", active: !!this.music && this.output === "echo", power: "on" }],
        queue: SONGS.map(([title, artist], i) => ({ entry: String(i), title, artist, artUrl: art })).slice(1),
      } }); break;
      case "lights": this.say({ type: "panel", panel: "lights", state: this.lights(connection, message) }); break;
      case "timers": this.say({ type: "panel", panel: "timers", state: { connection: "connected", timers: this.timers } }); break;
      case "agents": this.say({ type: "panel", panel: "agents", state: { connection, message, agents: this.agents } }); break;
      case "weather": {
        const start = this.now(), h = (i: number) => new Date(start + i * 3_600_000);
        this.say({ type: "panel", panel: "weather", state: {
          connection: "connected", now: { celsius: -4, feelsLike: -9, sky: "partly-cloudy", text: "Partly cloudy", isDay: h(0).getHours() > 7 && h(0).getHours() < 17, windKmh: 14 }, today: { low: -11, high: -2 }, updatedAt: this.when(-300),
          hours: Array.from({ length: 12 }, (_, i) => ({ at: h(i + 1).toISOString(), celsius: -4 - i * 0.6, sky: i > 2 && i < 6 ? "snow" as const : i > 5 ? "cloudy" as const : "partly-cloudy" as const, isDay: h(i + 1).getHours() > 7 && h(i + 1).getHours() < 17, rainChance: i > 2 && i < 6 ? 60 : 0 })),
        } });
      }
    }
  }
  private lights(connection: LightsPanel["connection"], message?: string): LightsPanel {
    const group = (lamps: Lamp[]) => { const on = lamps.filter((l) => l.on); return { lit: on.length, of: lamps.length, brightness: on.length ? Math.round(on.reduce((s, l) => s + (l.brightness ?? 100), 0) / on.length) : null, color: true, white: { min: 2200, max: 6500, now: 2700 } }; };
    const rooms: LightRoom[] = Object.entries(PLACES).map(([name, lamps]) => ({ name, lamps, ...group(this.lamps.filter((l) => lamps.includes(l.name))) }));
    return { connection, message, all: group(this.lamps), rooms, lamps: this.lamps, colors: ["red", "orange", "blue", "green", "purple", "pink"], looks: ["Movie", "Dinner", "Reading"] };
  }
}
