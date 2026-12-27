import type { ServerWebSocket } from "bun";
import { z } from "zod";
import { answer, hostMcp, type McpHost } from "./mcp.ts";

const TOKEN = "joshify-token";

interface Song {
  songId: string;
  title: string;
  artists: string;
  album: string | null;
  seconds: number | null;
}
interface Collection {
  id: string;
  title: string;
  detail: string;
}

const song = (songId: string, title: string, artists: string, album: string | null = null): Song => ({ songId, title, artists, album, seconds: 200 });

/** A small shop of music, with the traps of a real one: a title two artists share, and an artist whose name is also a title. */
export const CATALOG = {
  songs: [
    song("harvest-1", "Harvest Moon (2009 Remaster)", "Neil Young", "Harvest Moon"),
    song("harvest-2", "Harvest Moon", "Poolside", "Pacific Standard Time"),
    song("dreams-1", "Dreams", "Fleetwood Mac", "Rumours"),
    song("creep-01", "Creep", "Radiohead", "Pablo Honey"),
    song("karma-01", "Karma Police", "Radiohead", "OK Computer"),
    song("standby1", "Stand by Me", "Ben E. King"),
    song("wishyou1", "Wish You Were Here", "Pink Floyd"),
    song("saltpep1", "Salt and Pepper", "Somebody Else"),
    song("america1", "America", "Simon & Garfunkel"),
    song("toto-af1", "Africa", "TOTO"),
  ],
  artists: [{ id: "A1", title: "Neil Young", detail: "2M monthly audience" }, { id: "A2", title: "Radiohead", detail: "20M monthly audience" }, { id: "A3", title: "America", detail: "5M monthly audience" }],
  albums: [{ id: "L1", title: "Rumours", detail: "Fleetwood Mac · Album · 1977" }, { id: "L2", title: "OK Computer", detail: "Radiohead · Album · 1997" }],
  playlists: [{ id: "P1", title: "Jazz Classics", detail: "YouTube Music" }, { id: "P2", title: "Christmas Hits", detail: "YouTube Music" }],
  mine: [{ id: "M1", title: "Cooking", songCount: 2 }, { id: "M2", title: "Sunday Morning", songCount: 1 }],
};
const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9 ]/g, "").split(" ").filter((word) => word !== "" && word !== "by");
/** Like a real search: the closest first, and something even for nonsense. */
const ranked = <T>(things: readonly T[], query: string, textOf: (thing: T) => string): T[] => {
  const score = (thing: T) => words(query).filter((word) => words(textOf(thing)).includes(word)).length;
  return [...things].sort((a, b) => score(b) - score(a));
};

/** Joshify's MCP tools, with the inputs and answers of apps/server/src/agent/tools.ts. */
export class FakeJoshify {
  readonly token = TOKEN;
  readonly calls: { tool: string; args: Record<string, unknown> }[] = [];
  readonly session = new FakeSession();
  playMs = 0;
  playing = false;
  song: Song | null = null;
  upNext: Song[] = [];
  volume = 0.2;
  outcome: "Playing" | "Starting" | "TvAsleep" | "Failed" = "Playing";
  /** Without it, a search finds only what plays. */
  catalog: typeof CATALOG | null = null;
  readonly host: McpHost;

  constructor() {
    const songs = z.array(z.string()).optional();
    this.host = hostMcp({
      json: false,
      isToken: (token) => token === TOKEN,
      register: (server) => {
        const add = (name: string, inputSchema: Record<string, z.ZodType>, run: (args: Record<string, unknown>) => unknown) =>
          server.registerTool(name, { description: name, inputSchema: z.strictObject(inputSchema) }, async (args: Record<string, unknown>) => {
            this.calls.push({ tool: name, args });
            try {
              return answer(await run(args));
            } catch (error) {
              return answer({ _tag: "AgentToolError", message: (error as Error).message }, true);
            }
          });
        add("get_status", {}, () => this.status());
        add("play_on_tv", { songIds: songs, songs, shuffle: z.boolean().optional() }, async (args) => {
          await Bun.sleep(this.playMs);
          const ids = args["songIds"] as string[] | undefined;
          const chosen = ids === undefined ? undefined : this.catalog?.songs.filter((each) => ids.includes(each.songId));
          const name = (args["songs"] as string[] | undefined)?.[0] ?? "Harvest Moon";
          if (chosen !== undefined) [this.song = null, ...this.upNext] = chosen;
          this.song ??= { songId: "s1", title: name, artists: "Neil Young", album: null, seconds: 303 };
          this.playing = this.outcome === "Playing" || this.outcome === "Starting";
          return { outcome: this.outcome, message: "Playing on the TV.", missingSongIds: [], found: [{ name, song: this.song }], status: this.status() };
        });
        add("add_to_queue", { songIds: songs, songs, placement: z.enum(["next", "last"]) }, () => ({ added: 1, missingSongIds: [], found: [], status: this.status() }));
        add("control_playback", { action: z.enum(["pause", "resume", "next", "previous", "clear_queue"]) }, ({ action }) => {
          if (this.song === null) throw new Error("Nothing is queued. Use play_on_tv with songIds from search_music.");
          if (action === "pause") this.playing = false;
          if (action === "resume") this.playing = true;
          if (action === "next" && this.upNext.length > 0) this.song = this.upNext.shift() ?? null;
          return this.status();
        });
        add("set_tv_volume", { level: z.number().min(0).max(1) }, ({ level }) => {
          this.volume = level as number;
          return { confirmed: true, status: this.status() };
        });
        add("search_music", { queries: z.array(z.string()), kind: z.enum(["songs", "albums", "artists", "playlists"]).optional(), limit: z.number().optional() }, ({ queries, kind = "songs", limit = 5 }) => ({
          results: (queries as string[]).map((query) => ({ query, ...this.find(query, kind as "songs", limit as number), error: null })),
        }));
        add("get_songs", { from: z.enum(["album", "artist", "playlist", "radio", "my_playlist", "liked"]), id: z.string().optional(), limit: z.number().optional() }, ({ from, id }) => {
          const { songs: all = [], artists = [], albums = [], playlists = [], mine = [] } = this.catalog ?? {};
          const collection = [...artists, ...albums, ...playlists, ...mine].find((each) => each.id === id);
          if (from !== "liked" && collection === undefined) throw new Error("Not found.");
          const title = collection?.title ?? "Liked songs";
          const inside = from === "artist" ? all.filter((each) => each.artists === title) : from === "album" ? all.filter((each) => each.album === title) : all.slice(0, 3);
          return { title, total: inside.length, songs: inside };
        });
        add("get_library", {}, () => ({
          playlists: this.catalog?.mine ?? [],
          savedAlbums: (this.catalog?.albums ?? []).map(({ id, title, detail }) => ({ id, title, artists: detail.split(" · ")[0] })),
          followedArtists: (this.catalog?.artists ?? []).map(({ id, title }) => ({ id, name: title })),
          recentlyPlayed: (this.catalog?.songs ?? []).slice(0, 2),
        }));
        add("get_song_map", { songId: z.string() }, () => ({ title: "x", tempo: 112.4, drive: 0.5, sections: [] }));
      },
    });
  }

  private find(query: string, kind: "songs" | "albums" | "artists" | "playlists", limit: number): { songs: Song[]; collections: Collection[] } {
    if (this.catalog === null) return { songs: this.song === null ? [] : [this.song], collections: [] };
    if (kind === "songs") return { songs: ranked(this.catalog.songs, query, (each) => `${each.title} ${each.artists}`).slice(0, limit), collections: [] };
    return { songs: [], collections: ranked(this.catalog[kind], query, (each) => `${each.title} ${each.detail}`).slice(0, limit) };
  }

  private status() {
    return {
      playing: this.playing, song: this.song, positionSeconds: 12.5, device: this.song === null ? null : "TV", upNext: this.upNext, songsLeft: this.upNext.length,
      minutesLeft: 0, autoplay: true, shuffle: false, repeat: "Off", tv: "Open", tvVolume: this.volume,
    };
  }

  async stop(): Promise<void> {
    this.session.stop();
    await this.host.stop();
  }
}

interface Track {
  videoId: string;
  title: string;
  artists: string;
  album: string | null;
  durationSeconds: number | null;
  artworkUrl: string | null;
}

/** Joshify's playback session at /session, and the songs at /audio, as in packages/shared/src/session.ts. */
export class FakeSession {
  readonly received: { _tag: string; [key: string]: unknown }[] = [];
  readonly sound = new Uint8Array(1000).map((_, at) => at % 251);
  state = {
    devices: [{ id: "tv-1", name: "Living Room TV", kind: "Tv", online: true, waking: false, poweredOn: true as boolean | null, volume: 0.2 as number | null }],
    activeDeviceId: "tv-1" as string | null,
    queue: [] as { entryId: string; track: Track }[],
    currentEntryId: null as string | null,
    playing: false,
    positionSeconds: 0,
    positionAt: Date.now(),
    seekSeq: 0,
  };
  private entries = 0;
  private readonly sockets = new Set<ServerWebSocket<unknown>>();
  private readonly server;

  constructor() {
    this.server = Bun.serve<unknown>({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request, server) => {
        const { pathname } = new URL(request.url);
        if (pathname.startsWith("/audio/")) {
          const range = /^bytes=(\d+)-(\d+)?$/.exec(request.headers.get("range") ?? "");
          if (range === null) return new Response(this.sound, { headers: { "content-type": "audio/mp4", "accept-ranges": "bytes" } });
          const [from, to] = [Number(range[1]), Number(range[2] ?? this.sound.length - 1)];
          return new Response(this.sound.slice(from, to + 1), { status: 206, headers: { "content-type": "audio/mp4", "content-range": `bytes ${from}-${to}/${this.sound.length}` } });
        }
        return pathname === "/session" && server.upgrade(request, { data: null }) ? undefined : new Response("no", { status: 404 });
      },
      websocket: {
        open: () => {},
        close: (socket) => {
          this.sockets.delete(socket);
          this.state.devices = this.state.devices.filter((device) => device.kind !== "Web");
        },
        message: (socket, data) => {
          const message = JSON.parse(String(data)) as { _tag: string; [key: string]: unknown };
          this.received.push(message);
          this.take(socket, message);
          this.publish();
        },
      },
    });
  }

  get url(): string {
    return `ws://127.0.0.1:${this.server.port}/session`;
  }

  private take(socket: ServerWebSocket<unknown>, message: { _tag: string; [key: string]: unknown }): void {
    const { state } = this;
    const go = (entryId: string | null) => Object.assign(state, { currentEntryId: entryId, positionSeconds: 0, positionAt: Date.now(), seekSeq: state.seekSeq + 1, playing: entryId !== null });
    switch (message._tag) {
      case "Hello":
        this.sockets.add(socket);
        state.devices.push({ id: message["deviceId"] as string, name: message["name"] as string, kind: message["kind"] as string, online: true, waking: false, poweredOn: null, volume: null });
        return;
      case "Transfer":
        state.activeDeviceId = message["deviceId"] as string;
        return;
      case "PlayQueue":
        state.queue = (message["tracks"] as Track[]).map((track) => ({ entryId: `e${++this.entries}`, track }));
        return void go(state.queue[0]?.entryId ?? null);
      case "Seek":
        return void Object.assign(state, { positionSeconds: message["positionSeconds"], positionAt: Date.now(), seekSeq: state.seekSeq + 1 });
      case "SkipTo":
        return void go(message["entryId"] as string);
      case "Pause":
        state.playing = false;
        return;
      case "Progress":
        return void Object.assign(state, { positionSeconds: message["positionSeconds"], positionAt: Date.now() });
      case "TrackEnded":
      case "TrackFailed":
        return void go(state.queue[state.queue.findIndex((entry) => entry.entryId === message["entryId"]) + 1]?.entryId ?? null);
    }
  }

  publish(): void {
    this.sockets.forEach((socket) => socket.send(JSON.stringify({ _tag: "State", state: this.state, serverNow: Date.now() })));
  }
  send(message: { _tag: string; [key: string]: unknown }): void {
    this.sockets.forEach((socket) => socket.send(JSON.stringify(message)));
  }
  hangUp(): void {
    this.sockets.forEach((socket) => socket.close());
  }
  stop(): void {
    void this.server.stop(true);
  }
}
