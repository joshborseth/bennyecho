/**
 * What the Echo (or the browser preview) and the hub say to each other, over one WebSocket at /link.
 * Text frames are JSON. Binary frames are audio:
 *   device -> hub: 16 kHz mono signed 16-bit little-endian PCM, only between "listen.start" and "listen.end".
 *   hub -> device: one complete audio file (WAV or MP3), belonging to the "say" message just before it.
 */

export type Mood = "idle" | "listening" | "thinking" | "talking" | "happy" | "sleepy" | "alert";
export type CatSound = "meow" | "chirp" | "trill" | "purr";

export type DeviceMessage =
  | { type: "hello"; device: string; token: string; version: 1 }
  /** He heard his name, or was tapped. Audio frames follow. */
  | { type: "listen.start"; turn: string }
  | { type: "listen.end"; turn: string }
  /** Typed or offline-recognised words; the hub treats them like speech. */
  | { type: "text"; turn: string; text: string }
  /** Stop talking and drop the current turn. */
  | { type: "interrupt" }
  /** Answer to an "ask", from a button. */
  | { type: "answer"; ask: string; yes: boolean }
  | { type: "music"; action: "play" | "pause" | "next" | "previous" }
  | { type: "timer.cancel"; timer: string }
  /** The last audio of a reply has finished playing. */
  | { type: "say.done"; turn: string }
  /** Opens a panel. The hub answers with "panel", and again each time something in it changes, until it is closed. */
  | { type: "panel.open"; panel: PanelName }
  | { type: "panel.close"; panel: PanelName }
  /** Something done by hand. `id` is made up by the device; "tap.done" with the same id says how it went. */
  | { type: "tap"; id: string; do: Tap }
  /** This screen can play music by itself, so "echo" becomes a place to play. Sent again after every "welcome". */
  | { type: "player.ready" }
  /** While it plays or has just been paused: where it is. About once a second, and at once after a seek. */
  | { type: "player.at"; entry: string; positionMs: number; playing: boolean }
  /** The song is over, or can't be played. The hub sends the next "player". */
  | { type: "player.ended"; entry: string }
  | { type: "player.failed"; entry: string };

export type HubMessage =
  /** `utcOffset` is the hub's time zone in minutes east of UTC. The Echo's own time zone rules are years old and wrong. */
  | { type: "welcome"; name: string; now: string; utcOffset?: number }
  | { type: "denied"; reason: string }
  | { type: "mood"; mood: Mood }
  | { type: "heard"; turn: string; text: string; final: boolean }
  /** One sentence. `audio` true means a binary frame follows. `last` ends the reply. */
  | { type: "say"; turn: string; seq: number; text: string; audio: boolean; last: boolean }
  | { type: "sound"; sound: CatSound }
  | { type: "ask"; ask: string; question: string; detail?: string; expiresAt: string }
  | { type: "ask.closed"; ask: string }
  | { type: "agents"; agents: AgentCard[] }
  | { type: "music"; music: Music | null }
  | { type: "timers"; timers: Timer[] }
  | { type: "card"; card: InfoCard }
  | { type: "card.clear"; id: string }
  | { type: "problem"; message: string }
  /** The whole state of an open panel, on opening and after each change. It replaces what was there. */
  | ({ type: "panel" } & Panel)
  /** How a tap went. `message` is a plain sentence to show. */
  | { type: "tap.done"; id: string; ok: true; list?: MusicList; agent?: AgentReading }
  | { type: "tap.done"; id: string; ok: false; message: string }
  /** What this screen has to play, if it said "player.ready". Null: stop, nothing plays here. */
  | { type: "player"; play: PlayerOrder | null };

export interface AgentCard {
  id: string;
  title: string;
  project?: string;
  status: "working" | "needs-you" | "done" | "failed";
  /** One short plain sentence. */
  summary?: string;
  updatedAt: string;
}
export interface Music {
  title: string;
  artist: string;
  artUrl?: string;
  playing: boolean;
  where: string;
  positionMs: number;
  durationMs: number;
  /** Beats per minute, when known, so Benny can move in time. */
  bpm?: number;
}
/** With `pausedLeftMs` it stands still with that much left, and `endsAt` means nothing. */
export interface Timer { id: string; label?: string; startedAt?: string; endsAt: string; pausedLeftMs?: number }
export interface InfoCard { id: string; title: string; lines: string[]; icon?: "list" | "light" | "weather" | "info" }

export const LINK_PATH = "/link";
export const DEFAULT_HUB_PORT = 5210;
export const DEFAULT_VOICE_PORT = 5211;

// PANELS

export type PanelName = "music" | "lights" | "timers" | "agents" | "weather";
export type Panel =
  | { panel: "music"; state: MusicPanel }
  | { panel: "lights"; state: LightsPanel }
  | { panel: "timers"; state: TimersPanel }
  | { panel: "agents"; state: AgentsPanel }
  | { panel: "weather"; state: WeatherPanel };

/**
 * Whether the service behind a panel is there.
 *   connected       it answers, and the rest of the state is current
 *   not-connected   nothing is set up, or there is nothing in it, such as no lamps
 *   unreachable     it is set up but not answering; the rest is the last that was known
 *   signed-out      it wants a new sign-in on the server
 */
export type Connection = "connected" | "not-connected" | "unreachable" | "signed-out";
interface Connected {
  connection: Connection;
  /** One plain sentence to show, whenever `connection` is not "connected". */
  message?: string;
}

export interface MusicPanel extends Connected {
  now: Music | null;
  /** Where it can play. `active` is where it is now; none is when it plays on something else, which `now.where` names. */
  outputs: MusicOutput[];
  /** Percent, for the active output. Null when it can't be set right now. */
  volume: number | null;
  /** What comes next, at most 50. */
  queue: QueueItem[];
  /** What works at the moment. Without these, hide the slider and don't let the queue be tapped. */
  can: { seek: boolean; skipTo: boolean };
}
export interface MusicOutput {
  id: "tv" | "echo";
  name: string;
  active: boolean;
  /** "off": it is turned on when music is sent there, which can take half a minute. */
  power: "on" | "waking" | "off";
}
export interface QueueItem {
  /** For "music.skipTo". Missing when it can't be tapped. */
  entry?: string;
  title: string;
  artist: string;
  artUrl?: string;
  durationMs?: number;
}
export type MusicKind = "song" | "album" | "artist" | "playlist" | "my-playlist" | "liked";
/** Something to play or to look into. `kind` and `id` go back as they came. */
export interface MusicItem {
  kind: MusicKind;
  id: string;
  title: string;
  /** The artist of a song or album, or "42 songs". */
  detail?: string;
  /** Songs only. */
  artUrl?: string;
  durationMs?: number;
}
export interface MusicList {
  title: string;
  /** A search puts the best few of each kind here, songs first. */
  items: MusicItem[];
}
/** A song for this screen to play. When `entry` or `jump` differs from the last one, load it and go to `positionMs`. Otherwise only `playing` and `volume` changed. */
export interface PlayerOrder {
  entry: string;
  /** On the hub: the address of the link, with http for ws, and this path. */
  audioPath: string;
  title: string;
  artist: string;
  artUrl?: string;
  playing: boolean;
  /** Where it should be as this is sent. */
  positionMs: number;
  jump: number;
  /** Percent. */
  volume: number;
}

export interface LightsPanel extends Connected {
  /** Every lamp at once, or null when there are none. */
  all: LightGroup | null;
  rooms: LightRoom[];
  lamps: Lamp[];
  /** Names that work as `color`. */
  colors: string[];
  /** Presets by name, for `look`. */
  looks: string[];
}
interface LightGroup {
  /** How many are on, of how many. */
  lit: number;
  of: number;
  /** Percent, the average of those that are on. Null when all are off. */
  brightness: number | null;
  /** Present when at least one of its lamps can change its white. */
  white?: LampWhite;
  /** At least one of its lamps can show colors. */
  color: boolean;
}
export interface LightRoom extends LightGroup { name: string; lamps: string[] }
export interface Lamp {
  name: string;
  /** Null while it has not said. */
  on: boolean | null;
  brightness: number | null;
  white?: LampWhite;
  color: boolean;
}
/** Color temperature in kelvin: `min` is the warmest. `now` is null while it shows a color, or has not said. */
export interface LampWhite { min: number; max: number; now: number | null }
export type LightTarget = { all: true } | { room: string } | { lamp: string };

export interface TimersPanel extends Connected {
  timers: Timer[];
}

export interface AgentsPanel extends Connected {
  /** Those that wait for an answer first. `summary` is the last line, also while they work. */
  agents: AgentCard[];
}
export interface AgentReading {
  id: string;
  title: string;
  project?: string;
  status: AgentCard["status"];
  /** What it said last, as plain text. */
  text: string;
  /** What it asks. With one question, "agent.answer" can answer it. */
  questions: { text: string; choices: string[]; ownWords: boolean }[];
  /** Why it can't be answered from here, when it waits for something only T3 Code can take. */
  onlyInT3?: string;
}

export interface WeatherPanel extends Connected {
  now: { celsius: number; feelsLike: number; sky: Sky; text: string; isDay: boolean; windKmh: number } | null;
  today: { low: number; high: number } | null;
  /** The next 12 hours. `rainChance` is percent, and counts snow too. */
  hours: { at: string; celsius: number; sky: Sky; isDay: boolean; rainChance: number }[];
  updatedAt: string | null;
}
export type Sky = "clear" | "partly-cloudy" | "cloudy" | "fog" | "drizzle" | "rain" | "snow" | "thunder";

export type Tap =
  /** Answered with `list`. */
  | { what: "music.search"; query: string }
  | { what: "music.browse"; list: "playlists" | "recent" | "liked" | "albums" | "artists" }
  | { what: "music.look"; item: { kind: MusicKind; id: string } }
  /** Without `on`: where it plays now, or else the TV. Done when sound is on its way, which can take the TV 40 seconds. */
  | { what: "music.play"; item: { kind: MusicKind; id: string }; on?: MusicOutput["id"]; shuffle?: boolean }
  | { what: "music.control"; action: "play" | "pause" | "next" | "previous" }
  | { what: "music.seek"; positionMs: number }
  | { what: "music.volume"; percent: number }
  | { what: "music.moveTo"; output: MusicOutput["id"] }
  | { what: "music.skipTo"; entry: string }
  /** Off goes alone. Of `kelvin`, `color` and `look`, at most one; a `look` goes without brightness. Anything but off also turns it on. */
  | { what: "lights.set"; target: LightTarget; on?: boolean; brightness?: number; kelvin?: number; color?: string; look?: string }
  | { what: "timer.start"; minutes: number; label?: string }
  | { what: "timer.pause" | "timer.resume" | "timer.cancel"; timer: string }
  | { what: "timer.add"; timer: string; minutes: number }
  /** Answered with `agent`. */
  | { what: "agent.read"; agent: string }
  /** These two only ask: "ask" follows, he reads it out, and nothing happens without a yes. */
  | { what: "agent.answer"; agent: string; text: string }
  | { what: "agent.stop"; agent: string };
