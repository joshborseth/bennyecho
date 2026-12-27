import type { Music, MusicItem, MusicKind, MusicOutput, MusicPanel, PlayerOrder, QueueItem } from "@benny/protocol";
import { z } from "zod";
import { BENNY, type JoshifyLink, type JoshifyState, type Track } from "./joshify-link.ts";
import { log, reason } from "./log.ts";
import { type McpClient, ServiceError } from "./mcp.ts";
import { oneLine } from "./text.ts";

const Song = z.object({ songId: z.string(), title: z.string(), artists: z.string(), album: z.string().nullable(), seconds: z.number().nullable() });
export type Song = z.infer<typeof Song>;
const Collection = z.object({ id: z.string(), title: z.string(), detail: z.string() });
export type Collection = z.infer<typeof Collection>;
const NowPlaying = z.object({
  playing: z.boolean(),
  song: Song.nullable(),
  positionSeconds: z.number(),
  device: z.string().nullable(),
  upNext: z.array(Song).default([]),
  tv: z.string(),
  tvVolume: z.number().nullable(),
});
export type NowPlaying = z.infer<typeof NowPlaying>;
const Found = z.object({ results: z.array(z.object({ songs: z.array(Song), collections: z.array(Collection), error: z.string().nullable() })) });
const Songs = z.object({ title: z.string(), total: z.number(), songs: z.array(Song) });
const Library = z.object({
  playlists: z.array(z.object({ id: z.string(), title: z.string(), songCount: z.number() })),
  savedAlbums: z.array(z.object({ id: z.string(), title: z.string(), artists: z.string() })),
  followedArtists: z.array(z.object({ id: z.string(), name: z.string() })),
  recentlyPlayed: z.array(Song),
});
export type Library = z.infer<typeof Library>;
const Played = z.object({ outcome: z.enum(["Playing", "Starting", "TvAsleep", "Failed"]) });
export type Outcome = z.infer<typeof Played>["outcome"];

/** What to tell him when a song didn't start, or null when it did or is about to. */
export const whyNotPlaying = (outcome: Outcome | null, on: MusicOutput["id"]): string | null =>
  outcome === "TvAsleep"
    ? "The TV is asleep. Press power on its remote, and the music starts there."
    : outcome === "Failed"
      ? `I tried, but the ${on === "tv" ? "TV" : "Echo"} didn't start playing.`
      : null;

export type MusicRef = Pick<MusicItem, "kind" | "id">;

/** play_on_tv turns the TV on and waits up to 40 seconds for sound. */
const PLAY_TIMEOUT = 55_000;
/** How long the Echo gets to make a sound before it counts as still loading. */
const ECHO_STARTS_MS = 8_000;
const QUEUE_SHOWN = 50;
const SONGS_AT_ONCE = 100;
const SONGS_KNOWN = 3_000;
const SONG_ID = /^[\w-]{6,20}$/;
const ART_HOSTS = /(?:^|\.)(?:googleusercontent\.com|ytimg\.com|ggpht\.com)$/;

/** The screen that can play, if any. */
export interface EchoPlayer {
  readonly order: (play: PlayerOrder | null) => void;
}

/**
 * Joshify. Songs are found and started with the tools it has for agents. When
 * its session link is set up too, that says what plays, and adds the queue,
 * seeking, and the Echo as a place to play.
 */
export class MusicPlayer {
  private now: Music | null = null;
  private at = 0;
  private status: NowPlaying | null = null;
  private trouble: ServiceError | null = null;
  private watching = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly tempos = new Map<string, number | null>();
  /** Songs that were listed or found, so the Echo can be told what to play by their id. */
  private readonly known = new Map<string, Song>();
  private echo: EchoPlayer | null = null;
  private echoVolume = 50;
  private echoGone: ReturnType<typeof setTimeout> | null = null;
  private lastOrder = "";
  private lastPanel = "";
  private readonly moving = new Set<(entry: string) => void>();

  constructor(
    private readonly client: McpClient | null,
    private readonly link: JoshifyLink | null,
    private readonly pollMs: number,
    /** How long the Echo may be away before its music pauses. Joshify gives its players 15 seconds. */
    private readonly graceMs: number,
    /** Part of the address of a song on this hub, so only its own screens can fetch it. */
    private readonly audioKey: string,
    private readonly on: { readonly music: (music: Music | null) => void; readonly panel: () => void },
  ) {}

  get isSetUp(): boolean {
    return this.client !== null;
  }

  get current(): Music | null {
    if (this.now === null || !this.now.playing) return this.now;
    return { ...this.now, positionMs: Math.min(this.now.positionMs + Date.now() - this.at, this.now.durationMs || Number.MAX_SAFE_INTEGER) };
  }

  /** Follows what plays while someone is watching. */
  watch(on: boolean): void {
    if (on === this.watching || this.client === null) return;
    this.watching = on;
    this.link?.watch(on);
    if (this.timer !== null) clearTimeout(this.timer);
    if (on) void this.poll();
  }

  async call(tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    if (this.client === null) throw new ServiceError("Music isn't set up yet.", "refused");
    try {
      const answer = await this.client.call(tool, args, {
        ...(signal === undefined ? {} : { signal }),
        timeoutMs: tool === "play_on_tv" ? PLAY_TIMEOUT : 15_000,
      });
      this.trouble = null;
      this.learn(answer);
      return answer;
    } catch (error) {
      if (error instanceof ServiceError && error.kind !== "refused" && signal?.aborted !== true) {
        this.trouble = error;
        this.tellPanel();
      }
      throw error;
    }
  }

  // FINDING

  async search(kind: "songs" | "albums" | "artists" | "playlists", query: string, limit: number, signal?: AbortSignal): Promise<{ songs: Song[]; collections: Collection[] }> {
    const [found] = read(Found, await this.call("search_music", { queries: [query], kind, limit }, signal)).results;
    if (found === undefined || found.error !== null) throw new ServiceError("Joshify's search did not answer.", "unreachable");
    this.know(found.songs);
    return found;
  }

  async library(signal?: AbortSignal): Promise<Library> {
    const library = read(Library, await this.call("get_library", {}, signal));
    this.know(library.recentlyPlayed);
    return library;
  }

  async songsIn({ kind, id }: MusicRef, signal?: AbortSignal): Promise<{ title: string; songs: Song[] }> {
    if (kind === "song") {
      const song = this.known.get(id);
      return { title: song?.title ?? "", songs: [song ?? { songId: id, title: "", artists: "", album: null, seconds: null }] };
    }
    const from = kind === "my-playlist" ? "my_playlist" : kind;
    const found = read(Songs, await this.call("get_songs", { from, limit: SONGS_AT_ONCE, ...(kind === "liked" ? {} : { id }) }, signal));
    this.know(found.songs);
    return found;
  }

  private know(songs: readonly Song[]): void {
    if (this.known.size > SONGS_KNOWN) this.known.clear();
    songs.forEach((song) => this.known.set(song.songId, song));
  }

  // PLAYING

  /** Where music goes when nobody said where: to the Echo if it is there already, or else to the TV. */
  get usualOutput(): MusicOutput["id"] {
    return this.isOnEcho ? "echo" : "tv";
  }

  get hasEcho(): boolean {
    return this.echo !== null && this.link?.state != null;
  }

  async play(item: MusicRef, { on = this.usualOutput, shuffle = false }: { on?: MusicOutput["id"] | undefined; shuffle?: boolean | undefined } = {}, signal?: AbortSignal): Promise<Outcome> {
    const { songs } = await this.songsIn(item, signal);
    if (songs.length === 0) throw new ServiceError("There are no songs in that.", "refused");
    if (on === "tv") {
      return read(Played, await this.call("play_on_tv", { songIds: songs.map((song) => song.songId), ...(shuffle ? { shuffle } : {}) }, signal)).outcome;
    }
    if (songs.some((song) => song.title === "")) throw new ServiceError("That list is out of date. Look it up again.", "refused");
    this.needEcho();
    const started = this.echoStarts();
    this.link?.send({ _tag: "Transfer", deviceId: BENNY }, { _tag: "PlayQueue", tracks: songs.map(toTrack), startIndex: 0, playingFrom: null, shuffle });
    return started;
  }

  /** `null` when it was done at once, or how it went when the TV had to be started for it. */
  async control(action: "pause" | "resume" | "next" | "previous", signal?: AbortSignal): Promise<Outcome | null> {
    try {
      await this.call("control_playback", { action }, signal);
      return null;
    } catch (error) {
      if (!(error instanceof ServiceError) || error.kind !== "refused") throw error;
      // Its reasons are written for programs. There are two: no queue, or a player that has gone.
      if ((await this.look(signal)).song === null) throw new ServiceError("Nothing is playing.", "refused");
      if (action === "resume") return this.resumeOnTv(signal);
      throw new ServiceError("The music isn't on anywhere right now.", "refused");
    }
  }

  /** Plays on with what was queued, on the TV. */
  async resumeOnTv(signal?: AbortSignal): Promise<Outcome> {
    return read(Played, await this.call("play_on_tv", {}, signal)).outcome;
  }

  async look(signal?: AbortSignal): Promise<NowPlaying> {
    return read(NowPlaying, await this.call("get_status", {}, signal));
  }

  /** Moves the music without starting or stopping it. */
  async moveTo(output: MusicOutput["id"], signal?: AbortSignal): Promise<void> {
    if (output === "echo") {
      this.needEcho();
      this.link?.send({ _tag: "Transfer", deviceId: BENNY });
      return;
    }
    const tv = this.link?.state?.devices.find((device) => device.kind === "Tv");
    if (tv !== undefined && this.link?.send({ _tag: "Transfer", deviceId: tv.id })) return;
    // Without the session, the only way there is to play there.
    await this.resumeOnTv(signal);
  }

  seek(positionMs: number): void {
    const { entryId } = this.entry();
    this.link?.send({ _tag: "Seek", positionSeconds: Math.max(0, positionMs) / 1000 });
    if (this.link?.playing?.entryId === entryId) this.link.playing.positionSeconds = positionMs / 1000;
  }

  skipTo(entryId: string): void {
    const { state } = this.entry();
    if (!state.queue.some((entry) => entry.entryId === entryId)) throw new ServiceError("That song is not in the queue any more.", "refused");
    this.link?.send({ _tag: "SkipTo", entryId });
  }

  /** Percent, for whatever plays now, or null when it can't be set from here. */
  get volume(): number | null {
    if (this.isOnEcho) return this.echoVolume;
    const { state } = this.link ?? { state: null };
    if (state != null) {
      const active = state.devices.find((device) => device.id === state.activeDeviceId) ?? state.devices.find((device) => device.kind === "Tv");
      return active?.kind !== "Tv" || active.volume === null ? null : Math.round(active.volume * 100);
    }
    return this.status?.tvVolume == null ? null : Math.round(this.status.tvVolume * 100);
  }

  async setVolume(percent: number, signal?: AbortSignal): Promise<void> {
    const level = Math.min(100, Math.max(0, Math.round(percent)));
    if (this.isOnEcho) return this.setEchoVolume(level);
    if (this.volume === null) throw new ServiceError("The volume can't be set from here right now.", "refused");
    await this.call("set_tv_volume", { level: level / 100 }, signal);
  }

  // THE ECHO AS A PLAYER

  attachEcho(echo: EchoPlayer): void {
    if (this.link === null) return;
    if (this.echoGone !== null) clearTimeout(this.echoGone);
    this.echoGone = null;
    // One screen plays at a time, the one that came last.
    if (this.echo !== null && this.echo !== echo) this.echo.order(null);
    this.echo = echo;
    this.lastOrder = "";
    this.follow();
  }

  detachEcho(echo: EchoPlayer): void {
    if (this.echo !== echo) return;
    this.echo = null;
    this.follow();
  }

  /** Music sent to an Echo that isn't there. A short break in the Wi-Fi changes nothing, but after that nobody hears it. */
  private pauseUnheard(): void {
    const isUnheard = this.isActive && this.echo === null && this.link?.state?.playing === true;
    if (isUnheard === (this.echoGone !== null)) return;
    if (this.echoGone !== null) clearTimeout(this.echoGone);
    this.echoGone = isUnheard ? setTimeout(() => this.link?.send({ _tag: "Pause" }), this.graceMs) : null;
  }

  /** The session is open, after a start or a break: Joshify has to hear the volume again. */
  joined(): void {
    this.lastOrder = "";
    this.link?.send({ _tag: "Volume", level: this.echoVolume / 100 });
  }

  /** The Echo's own word on where it is. */
  echoAt(echo: EchoPlayer, entryId: string, positionMs: number, playing: boolean): void {
    if (this.link === null || this.echo !== echo || !this.isActive || this.link.state?.currentEntryId !== entryId) return;
    this.link.playing = { entryId, positionSeconds: positionMs / 1000, playing };
    this.link.send({ _tag: "Progress", entryId, positionSeconds: positionMs / 1000, playing });
    if (playing) this.moving.forEach((tell) => tell(entryId));
  }

  echoEnded(echo: EchoPlayer, entryId: string, hasFailed: boolean): void {
    if (this.echo !== echo) return;
    this.link?.send(hasFailed ? { _tag: "TrackFailed", entryId, message: "The Echo could not play it." } : { _tag: "TrackEnded", entryId });
  }

  setEchoVolume(percent: number): void {
    this.echoVolume = percent;
    this.link?.send({ _tag: "Volume", level: percent / 100 });
    this.follow();
  }

  /** A song for one of this hub's screens, straight from Joshify. */
  async audio(songId: string, range: string | null, signal: AbortSignal): Promise<Response | null> {
    if (this.link === null || !SONG_ID.test(songId)) return null;
    return fetch(`${this.link.audioOrigin}/audio/${songId}`, { headers: range === null ? {} : { range }, signal });
  }

  private get isActive(): boolean {
    return this.link?.state?.activeDeviceId === BENNY;
  }
  private get isOnEcho(): boolean {
    return this.isActive && this.echo !== null;
  }

  private needEcho(): void {
    if (this.link === null) throw new ServiceError("Music can only play on the TV for now.", "refused");
    if (this.link.state === null) throw new ServiceError("Joshify is not answering.", "unreachable");
    if (this.echo === null) throw new ServiceError("The Echo can't play music right now.", "refused");
  }

  private entry(): { state: JoshifyState; entryId: string } {
    const state = this.link?.state ?? null;
    if (state === null) throw new ServiceError("That can't be done from here right now.", "refused");
    if (state.currentEntryId === null) throw new ServiceError("Nothing is playing.", "refused");
    return { state, entryId: state.currentEntryId };
  }

  private echoStarts(): Promise<Outcome> {
    const before = this.link?.state?.currentEntryId;
    return new Promise((resolve) => {
      const done = (outcome: Outcome) => {
        clearTimeout(timer);
        this.moving.delete(check);
        resolve(outcome);
      };
      const check = (entry: string) => entry !== before && done("Playing");
      const timer = setTimeout(() => done("Starting"), ECHO_STARTS_MS);
      this.moving.add(check);
    });
  }

  // WHAT PLAYS

  /** Joshify's session changed, or the Echo's part in it. */
  follow(): void {
    const { link } = this;
    if (link === null) return;
    const { state } = link;
    if (state !== null) {
      const current = state.queue.find((entry) => entry.entryId === state.currentEntryId);
      if (current !== undefined && state.playing) void this.learnTempo(current.track.videoId);
      this.show(
        current === undefined
          ? null
          : {
              ...this.describe({ songId: current.track.videoId, title: current.track.title, artists: current.track.artists, seconds: current.track.durationSeconds }, current.track.artworkUrl),
              playing: state.playing,
              where: this.isActive ? "Echo" : oneLine(state.devices.find((device) => device.id === state.activeDeviceId)?.name ?? "Nowhere", 40),
              positionMs: Math.round(link.position * 1000),
            },
      );
    }
    this.direct();
    this.pauseUnheard();
    this.tellPanel();
  }

  /** Tells the Echo what to do, when that is something new. */
  private direct(): void {
    const { link, echo } = this;
    if (link === null || echo === null || link.state === null) return;
    const { state } = link;
    const entry = this.isActive ? state.queue.find(({ entryId }) => entryId === state.currentEntryId) : undefined;
    if (entry === undefined) link.playing = null;
    const key = entry === undefined ? "none" : [entry.entryId, state.seekSeq, state.playing, this.echoVolume].join(" ");
    if (key === this.lastOrder) return;
    this.lastOrder = key;
    if (entry === undefined) return echo.order(null);
    const { title, artist, artUrl } = this.describe({ songId: entry.track.videoId, title: entry.track.title, artists: entry.track.artists, seconds: null }, entry.track.artworkUrl);
    echo.order({
      entry: entry.entryId,
      audioPath: `/audio/${encodeURIComponent(entry.track.videoId)}?key=${this.audioKey}`,
      title,
      artist,
      ...(artUrl === undefined ? {} : { artUrl }),
      playing: state.playing,
      positionMs: Math.round(link.position * 1000),
      jump: state.seekSeq,
      volume: this.echoVolume,
    });
  }

  panel(): MusicPanel {
    const state = this.link?.state ?? null;
    const { status } = this;
    const queue: QueueItem[] =
      state !== null
        ? state.queue
            .slice(state.queue.findIndex((entry) => entry.entryId === state.currentEntryId) + 1)
            .slice(0, QUEUE_SHOWN)
            .map(({ entryId, track }) => ({ entry: entryId, ...this.queued({ songId: track.videoId, title: track.title, artists: track.artists, seconds: track.durationSeconds }, track.artworkUrl) }))
        : (status?.upNext ?? []).map((song) => this.queued(song, null));
    return {
      ...this.connection(),
      now: this.current,
      outputs: this.outputs(),
      volume: this.volume,
      queue,
      can: { seek: state?.currentEntryId != null, skipTo: state !== null },
    };
  }

  private connection(): Pick<MusicPanel, "connection" | "message"> {
    if (this.client === null) return { connection: "not-connected", message: "Joshify isn't connected yet." };
    if (this.trouble?.kind === "auth") return { connection: "signed-out", message: "Joshify doesn't accept the hub's token." };
    if (this.trouble !== null) return { connection: "unreachable", message: "Joshify isn't answering right now." };
    return { connection: "connected" };
  }

  private outputs(): MusicOutput[] {
    const state = this.link?.state ?? null;
    const outputs: MusicOutput[] = [];
    if (state !== null) {
      const tv = state.devices.find((device) => device.kind === "Tv");
      if (tv !== undefined) outputs.push({ id: "tv", name: oneLine(tv.name, 40), active: tv.id === state.activeDeviceId, power: tv.online || tv.poweredOn === true ? "on" : tv.waking ? "waking" : "off" });
    } else if (this.status !== null && this.status.tv !== "None") {
      const { tv, device } = this.status;
      outputs.push({ id: "tv", name: "TV", active: device !== null && /\btv\b/i.test(device), power: tv === "Open" || tv === "On" ? "on" : tv === "Waking" ? "waking" : "off" });
    }
    if (this.hasEcho) outputs.push({ id: "echo", name: "Echo", active: this.isActive, power: "on" });
    return outputs;
  }

  private describe(song: Pick<Song, "songId" | "title" | "artists" | "seconds">, artwork: string | null): Omit<Music, "playing" | "where" | "positionMs"> {
    const bpm = this.tempos.get(song.songId);
    const artUrl = artOf(song.songId, artwork);
    return {
      title: oneLine(song.title, 120),
      artist: oneLine(song.artists, 120),
      ...(artUrl === undefined ? {} : { artUrl }),
      durationMs: Math.round((song.seconds ?? 0) * 1000),
      ...(bpm ? { bpm } : {}),
    };
  }

  private queued(song: Pick<Song, "songId" | "title" | "artists" | "seconds">, artwork: string | null): QueueItem {
    const { title, artist, artUrl, durationMs } = this.describe(song, artwork);
    return { title, artist, ...(artUrl === undefined ? {} : { artUrl }), ...(durationMs > 0 ? { durationMs } : {}) };
  }

  private async poll(): Promise<void> {
    let wait = this.pollMs;
    try {
      // With the session, changes come by themselves. This only checks that the tools still answer.
      const hasSession = this.link?.state != null;
      await this.call("get_status", {});
      if (hasSession || !this.now?.playing) wait *= hasSession ? 12 : 3;
    } catch (error) {
      log.warn("music.unreachable", { error: reason(error) });
      if (this.link?.state == null) this.show(null);
      wait *= 12;
    }
    if (!this.watching) return;
    // Two looks can overlap when a screen reconnects. Only the last one goes on.
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.poll(), wait);
  }

  /** Every answer that carries the player's status updates the screen, so a tap shows at once. */
  private learn(answer: unknown): void {
    const inside = answer !== null && typeof answer === "object" && "status" in answer ? answer.status : answer;
    const status = NowPlaying.safeParse(inside);
    if (status.success) {
      this.status = status.data;
      const { song, playing, positionSeconds, device } = status.data;
      // The session knows better, and sooner.
      if (this.link?.state == null) {
        this.show(song === null ? null : { ...this.describe(song, null), playing, where: oneLine(device ?? "Nowhere", 40), positionMs: Math.round(positionSeconds * 1000) });
        if (song !== null && playing) void this.learnTempo(song.songId);
      }
    }
    this.tellPanel();
  }

  private show(music: Music | null): void {
    const before = this.current;
    const same =
      before !== null &&
      music !== null &&
      before.title === music.title &&
      before.artist === music.artist &&
      before.playing === music.playing &&
      before.where === music.where &&
      before.bpm === music.bpm &&
      Math.abs(before.positionMs - music.positionMs) < 2_500;
    this.now = music;
    this.at = Date.now();
    if (same || (before === null && music === null)) return;
    this.lastPanel = "";
    this.on.music(music);
  }

  /** The panel again, when more than the clock of the song moved. */
  private tellPanel(): void {
    const panel = this.panel();
    const key = JSON.stringify({ ...panel, now: panel.now === null ? null : { ...panel.now, positionMs: 0 } });
    if (key === this.lastPanel) return;
    this.lastPanel = key;
    this.on.panel();
  }

  /** Asked once per song, in the background: the first time, Joshify may listen to it for a minute. */
  private async learnTempo(songId: string): Promise<void> {
    if (this.tempos.has(songId) || this.client === null) return;
    if (this.tempos.size > 500) this.tempos.clear();
    this.tempos.set(songId, null);
    try {
      const map = z.object({ tempo: z.number().positive() }).parse(await this.client.call("get_song_map", { songId }, { timeoutMs: 90_000 }));
      this.tempos.set(songId, Math.round(map.tempo));
      if (this.link?.state != null) this.follow();
      else if (this.current !== null) await this.call("get_status", {});
    } catch (error) {
      log.info("music.no_tempo", { error: reason(error) });
    }
  }
}

/** What a service answered, or a plain error when it is not what it should be. */
const read = <T>(schema: z.ZodType<T>, answer: unknown): T => {
  const result = schema.safeParse(answer);
  if (!result.success) throw new ServiceError("Joshify gave an answer the hub can't read.", "unreachable");
  return result.data;
};

/** Only from the hosts Joshify itself takes covers from. Songs without one have a picture under their id. */
const artOf = (songId: string, artwork: string | null): string | undefined => {
  if (artwork !== null && URL.canParse(artwork)) {
    const { protocol, hostname } = new URL(artwork);
    if (protocol === "https:" && ART_HOSTS.test(hostname)) return artwork;
  }
  return SONG_ID.test(songId) ? `https://i.ytimg.com/vi/${songId}/mqdefault.jpg` : undefined;
};

const toTrack = (song: Song): Track => ({
  videoId: song.songId,
  title: song.title,
  artists: song.artists,
  album: song.album,
  durationSeconds: song.seconds,
  artworkUrl: artOf(song.songId, null) ?? null,
});

export const songItem = (song: Song): MusicItem => {
  const artUrl = artOf(song.songId, null);
  return {
    kind: "song",
    id: song.songId,
    title: oneLine(song.title, 120),
    detail: oneLine(song.artists, 120),
    ...(artUrl === undefined ? {} : { artUrl }),
    ...(song.seconds === null ? {} : { durationMs: Math.round(song.seconds * 1000) }),
  };
};
export const collectionItem = (kind: MusicKind, { id, title, detail }: Collection): MusicItem => ({ kind, id, title: oneLine(title, 120), ...(detail === "" ? {} : { detail: oneLine(detail, 120) }) });
