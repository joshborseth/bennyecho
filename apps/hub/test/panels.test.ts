import { afterEach, describe, expect, test } from "bun:test";
import type { MusicItem, Tap } from "@benny/protocol";
import { CATALOG } from "./fakes/joshify.ts";
import { furnished, type Home, Screen, withSession } from "./home.ts";

let home: Home;
afterEach(async () => {
  expect(home.screen.complaints).toEqual([]);
  // No tap may ever go through his ears.
  expect(home.claude.requests).toEqual([]);
  await home.stop();
});

const fine = { type: "tap.done", ok: true };
const calls = (tool: string) => home.joshify.calls.filter((call) => call.tool === tool).map((call) => call.args);

describe("panels", () => {
  test("open with the whole state, follow it, and fall silent when closed", async () => {
    home = await furnished();
    const { screen, lights } = home;
    expect((await screen.open("timers")).timers).toEqual([]);
    await screen.open("lights");
    // By voice, by tap or by a wall switch: the panel shows it.
    await screen.type("bedroom on");
    await screen.panel("lights", (state) => state.rooms.find((room) => room.name === "Bedroom")?.lit === 2);
    lights.on.delete("Bedroom Left");
    lights.publish("Bedroom Left", { state: "OFF", brightness: 254 });
    await screen.panel("lights", (state) => state.rooms.find((room) => room.name === "Bedroom")?.lit === 1);
    screen.send({ type: "panel.close", panel: "lights" });
    const from = screen.messages.length;
    await screen.type("kitchen on");
    await Bun.sleep(80);
    expect(screen.messages.slice(from).filter((message) => message.type === "panel")).toEqual([]);
  });

  test("a new connection starts with none open", async () => {
    home = await furnished();
    await home.screen.open("timers");
    await home.screen.close();
    const again = (home.screen = await Screen.open(home.hub.port));
    await again.tap({ what: "timer.start", minutes: 1 });
    expect(again.messages.filter((message) => message.type === "panel")).toEqual([]);
  });

  test("nothing set up is a state, and a tap says it in words", async () => {
    home = await furnished({ config: { music: null, lightsUrl: null, agents: null, weather: null } });
    const { screen } = home;
    expect(await screen.open("lights")).toMatchObject({ connection: "not-connected", message: "No lights are connected yet.", all: null, rooms: [], lamps: [] });
    expect(await screen.open("music")).toMatchObject({ connection: "not-connected", message: "Joshify isn't connected yet.", now: null, outputs: [], volume: null, queue: [], can: { seek: false, skipTo: false } });
    expect(await screen.open("agents")).toMatchObject({ connection: "not-connected", message: "T3 Code isn't connected yet.", agents: [] });
    expect(await screen.open("weather")).toMatchObject({ connection: "not-connected", message: "No home location is set on the hub yet.", now: null, hours: [] });
    expect(await screen.tap({ what: "music.search", query: "creep" })).toMatchObject({ ok: false, message: "Music isn't set up yet." });
    expect(await screen.tap({ what: "lights.set", target: { all: true }, on: true })).toMatchObject({ ok: false, message: "The lights aren't set up yet." });
    expect(await screen.tap({ what: "agent.read", agent: "t" })).toMatchObject({ ok: false, message: "T3 Code isn't set up yet." });
    expect(screen.messages.filter((message) => message.type === "problem")).toEqual([]);
  });

  test("services that go down show it, and come back", async () => {
    home = await furnished();
    const { screen, lights, joshify } = home;
    expect((await screen.open("lights")).connection).toBe("connected");
    lights.hangUp();
    await screen.panel("lights", (state) => state.connection === "unreachable" && state.message === "The lights aren't answering right now." && state.rooms.length === 3);
    await screen.panel("lights", (state) => state.connection === "connected");
    expect((await screen.open("music")).connection).toBe("connected");
    await joshify.host.stop();
    expect(await screen.tap({ what: "music.control", action: "pause" })).toMatchObject({ ok: false, message: "Joshify isn't answering right now." });
    expect((await screen.panel("music", (state) => state.connection === "unreachable")).message).toBe("Joshify isn't answering right now.");
  });

  test("a home without lamps says not connected", async () => {
    home = await furnished({ before: ({ lights }) => Object.assign(lights, { devices: [], groups: [], presets: [] }) });
    expect(await home.screen.open("lights")).toMatchObject({ connection: "not-connected", all: null, lamps: [] });
  });

  test("a tap nobody knows gets an answer, and does nothing", async () => {
    home = await furnished();
    const refused = { ok: false, message: "The hub doesn't understand that button." };
    for (const wrong of [
      { what: "doors.open" }, { what: "music.volume", percent: 400 }, { what: "music.play", item: { kind: "video", id: "x" } }, { what: "lights.set", target: {}, on: true },
      { what: "lights.set", target: { all: true }, color: "Full red" }, { what: "timer.start", minutes: 0 }, { what: "timer.start", minutes: 1e9 }, null,
    ]) {
      expect(await home.screen.tap(wrong as unknown as Tap)).toMatchObject(refused);
    }
    expect(home.lights.frames).toEqual([]);
  });
});

describe("music", () => {
  test("search and browse, look inside, and play", async () => {
    home = await furnished();
    const { screen } = home;
    const found = await screen.tap({ what: "music.search", query: "radiohead" });
    if (!found.ok || found.list === undefined) throw new Error("no list");
    expect(found.list.title).toBe("radiohead");
    // Songs first, then one kind after the other.
    expect([...new Set(found.list.items.map((item) => item.kind))]).toEqual(["song", "artist", "album", "playlist"]);
    expect(found.list.items[0]).toEqual({ kind: "song", id: "creep-01", title: "Creep", detail: "Radiohead", artUrl: "https://i.ytimg.com/vi/creep-01/mqdefault.jpg", durationMs: 200_000 });

    const browse = async (list: "playlists" | "recent" | "liked" | "albums" | "artists") => {
      const done = await screen.tap({ what: "music.browse", list });
      return done.ok ? done.list?.items.map((item: MusicItem) => `${item.kind} ${item.title}${item.detail === undefined ? "" : `, ${item.detail}`}`) : done.message;
    };
    expect(await browse("playlists")).toEqual(["liked Liked songs", "my-playlist Cooking, 2 songs", "my-playlist Sunday Morning, 1 song"]);
    expect(await browse("recent")).toEqual(["song Harvest Moon (2009 Remaster), Neil Young", "song Harvest Moon, Poolside"]);
    expect(await browse("liked")).toHaveLength(3);
    expect(await browse("albums")).toEqual(["album Rumours, Fleetwood Mac", "album OK Computer, Radiohead"]);
    expect(await browse("artists")).toEqual(["artist Neil Young", "artist Radiohead", "artist America"]);

    const album = await screen.tap({ what: "music.look", item: { kind: "album", id: "L1" } });
    expect(album).toMatchObject({ ...fine, list: { title: "Rumours", items: [{ kind: "song", title: "Dreams" }] } });
    expect(await screen.tap({ what: "music.play", item: { kind: "artist", id: "A2" }, shuffle: true })).toMatchObject(fine);
    expect(calls("play_on_tv")).toEqual([{ songIds: ["creep-01", "karma-01"], shuffle: true }]);
    expect(await screen.tap({ what: "music.play", item: { kind: "album", id: "gone" } })).toMatchObject({ ok: false, message: "Joshify turned that down." });
  });

  test("buttons and volume, with the panel following", async () => {
    home = await furnished({ before: ({ joshify }) => Object.assign(joshify, { song: CATALOG.songs[3], upNext: CATALOG.songs.slice(4, 6), playing: true }) });
    const { screen, joshify } = home;
    await screen.open("music");
    const state = await screen.panel("music", (each) => each.now !== null);
    expect(state).toMatchObject({
      connection: "connected", now: { title: "Creep", artist: "Radiohead", playing: true, where: "TV" }, outputs: [{ id: "tv", name: "TV", active: true, power: "on" }], volume: 20,
      queue: [{ title: "Karma Police", artist: "Radiohead" }, { title: "Stand by Me" }], can: { seek: false, skipTo: false },
    });
    // Without Joshify's session the queue can only be looked at.
    expect(state.queue.some((item) => "entry" in item)).toBe(false);
    expect(await screen.tap({ what: "music.control", action: "pause" })).toMatchObject(fine);
    await screen.panel("music", (each) => each.now?.playing === false);
    expect(await screen.tap({ what: "music.control", action: "play" })).toMatchObject(fine);
    expect(await screen.tap({ what: "music.control", action: "next" })).toMatchObject(fine);
    await screen.panel("music", (each) => each.now?.title === "Karma Police" && each.queue.length === 1);
    expect(await screen.tap({ what: "music.seek", positionMs: 5000 })).toMatchObject({ ok: false, message: "That can't be done from here right now." });
    expect(await screen.tap({ what: "music.moveTo", output: "echo" })).toMatchObject({ ok: false, message: "Music can only play on the TV for now." });
    // A dragged slider: the first and the last, and few between.
    const drags = await Promise.all([25, 30, 35, 40, 45].map((percent) => screen.tap({ what: "music.volume", percent })));
    expect(drags.every((done) => done.ok)).toBe(true);
    expect(calls("set_tv_volume")).toEqual([{ level: 0.25 }, { level: 0.45 }]);
    await screen.panel("music", (each) => each.volume === 45);
    joshify.outcome = "TvAsleep";
    expect(await screen.tap({ what: "music.play", item: { kind: "liked", id: "liked" } })).toMatchObject({ ok: false, message: "The TV is asleep. Press power on its remote, and the music starts there." });
  });

  test("with Joshify's session: queue, seeking, and a song from the queue", async () => {
    home = await furnished({ config: withSession });
    const { screen, joshify } = home;
    const { session } = joshify;
    const track = (song: (typeof CATALOG.songs)[number]) => ({ videoId: song.songId, title: song.title, artists: song.artists, album: song.album, durationSeconds: song.seconds, artworkUrl: null });
    Object.assign(session.state, { queue: CATALOG.songs.slice(2, 5).map((song, at) => ({ entryId: `q${at}`, track: track(song) })), currentEntryId: "q0", playing: true, positionSeconds: 10, positionAt: Date.now() });
    session.publish();
    await screen.open("music");
    const state = await screen.panel("music", (each) => each.now?.title === "Dreams");
    expect(state).toMatchObject({ outputs: [{ id: "tv", name: "Living Room TV", active: true, power: "on" }], can: { seek: true, skipTo: true }, queue: [{ entry: "q1", title: "Creep" }, { entry: "q2", title: "Karma Police" }] });
    expect(await screen.tap({ what: "music.seek", positionMs: 90_000 })).toMatchObject(fine);
    await screen.panel("music", (each) => (each.now?.positionMs ?? 0) >= 90_000);
    expect(await screen.tap({ what: "music.skipTo", entry: "q2" })).toMatchObject(fine);
    await screen.panel("music", (each) => each.now?.title === "Karma Police" && each.queue.length === 0);
    expect(await screen.tap({ what: "music.skipTo", entry: "old" })).toMatchObject({ ok: false, message: "That song is not in the queue any more." });
    expect((await screen.type("play it again")).text).toBe("From the top.");
    expect(session.received.at(-1)).toEqual({ _tag: "Seek", positionSeconds: 0 });
    // What Joshify tells everyone in the house, he shows too.
    session.send({ _tag: "Notice", message: "That song can't be played." });
    expect((await screen.next("problem")).message).toBe("That song can't be played.");
  });
});

describe("music on the Echo", () => {
  const open = async () => {
    home = await furnished({ config: withSession });
    home.screen.send({ type: "player.ready" });
    await home.screen.open("music");
    await home.screen.panel("music", (state) => state.outputs.some((output) => output.id === "echo"));
    return home;
  };

  test("the hub says what to play, hands it the song, and moves on when it is over", async () => {
    const { screen, hub, joshify } = await open();
    await screen.tap({ what: "music.search", query: "radiohead" });
    const from = screen.messages.length;
    const playing = screen.tap({ what: "music.play", item: { kind: "artist", id: "A2" }, on: "echo" });
    const { play } = await screen.next("player", from, (message) => message.play !== null);
    if (play === null) throw new Error("nothing to play");
    expect(play).toMatchObject({ title: "Creep", artist: "Radiohead", playing: true, volume: 50 });
    expect(play.positionMs).toBeLessThan(500);

    // The song comes through the hub, in pieces if the player wants.
    const address = `http://127.0.0.1:${hub.port}${play.audioPath}`;
    const whole = await fetch(address);
    expect([whole.status, whole.headers.get("content-type"), (await whole.bytes()).length]).toEqual([200, "audio/mp4", 1000]);
    const part = await fetch(address, { headers: { range: "bytes=100-199" } });
    expect([part.status, part.headers.get("content-range")]).toEqual([206, "bytes 100-199/1000"]);
    expect(await part.bytes()).toEqual(joshify.session.sound.slice(100, 200));
    // Nobody else on the network gets it, and nothing else of Joshify is reachable.
    expect((await fetch(address.replace(/key=.*/, "key=guess"))).status).toBe(404);
    expect((await fetch(address.replace("/audio/creep-01", "/audio/..%2Fsession"))).status).toBe(404);

    // The tap is done once sound is on its way.
    screen.send({ type: "player.at", entry: play.entry, positionMs: 300, playing: true });
    expect(await playing).toMatchObject(fine);
    const state = await screen.panel("music", (each) => each.now?.where === "Echo");
    expect(state.outputs).toEqual([{ id: "tv", name: "Living Room TV", active: false, power: "on" }, { id: "echo", name: "Echo", active: true, power: "on" }]);
    expect(joshify.session.received.some((message) => message._tag === "Progress" && message["entryId"] === play.entry)).toBe(true);

    screen.send({ type: "player.ended", entry: play.entry });
    const next = await screen.next("player", from, (message) => message.play?.title === "Karma Police");
    screen.send({ type: "player.failed", entry: next.play?.entry ?? "" });
    await screen.panel("music", (each) => each.now === null);
    expect(joshify.session.received.filter((message) => message._tag.startsWith("Track")).map((message) => message._tag)).toEqual(["TrackEnded", "TrackFailed"]);
  });

  test("volume and seeking go to the Echo while it plays there, and moving away stops it", async () => {
    const { screen, joshify } = await open();
    await screen.tap({ what: "music.search", query: "radiohead" });
    const started = screen.type("play Radiohead on the Echo");
    const { play } = await screen.next("player", 0, (message) => message.play !== null);
    screen.send({ type: "player.at", entry: play?.entry ?? "", positionMs: 200, playing: true });
    expect((await started).text).toBe("Playing Radiohead.");
    expect((await screen.type("volume to 30 percent")).text).toBe("Volume at 30 percent.");
    expect((await screen.next("player", 0, (message) => message.play?.volume === 30)).play?.jump).toBe(play?.jump as number);
    expect(calls("set_tv_volume")).toEqual([]);
    const from = screen.messages.length;
    await screen.tap({ what: "music.seek", positionMs: 60_000 });
    const moved = await screen.next("player", from);
    expect(moved.play?.jump).not.toBe(play?.jump as number);
    expect(moved.play?.positionMs).toBeGreaterThanOrEqual(60_000);
    expect(await screen.tap({ what: "music.moveTo", output: "tv" })).toMatchObject(fine);
    await screen.next("player", from, (message) => message.play === null);
    expect(joshify.session.state).toMatchObject({ activeDeviceId: "tv-1", playing: true });
  });

  test("a short break in the line changes nothing, a long one pauses", async () => {
    const { screen, joshify } = await open();
    const kitchen = await Screen.open(home.hub.port, { device: "kitchen", token: "a-device-token-only-for-tests-2" });
    await screen.tap({ what: "music.search", query: "radiohead" });
    void screen.tap({ what: "music.play", item: { kind: "song", id: "creep-01" }, on: "echo" }).catch(() => {});
    await screen.next("player", 0, (message) => message.play !== null);
    await screen.close();
    await Bun.sleep(30);
    home.screen = await Screen.open(home.hub.port);
    home.screen.send({ type: "player.ready" });
    expect((await home.screen.next("player", 0)).play?.title).toBe("Creep");
    await Bun.sleep(100);
    expect(joshify.session.state.playing).toBe(true);
    await home.screen.close();
    await kitchen.until(() => !joshify.session.state.playing);
    await kitchen.close();
  });
});

describe("lights", () => {
  test("the panel holds rooms, lamps and what each can do", async () => {
    home = await furnished();
    await home.screen.tap({ what: "lights.set", target: { room: "Kitchen" }, brightness: 50 });
    await home.screen.open("lights");
    const state = await home.screen.panel("lights", (each) => each.rooms.find((room) => room.name === "Kitchen")?.brightness === 50);
    expect(state.connection).toBe("connected");
    expect(state.all).toMatchObject({ lit: 2, of: 6, brightness: 50, color: true });
    // Rooms only, not "All Lights" or "Rest of the House".
    expect(state.rooms.map((room) => room.name)).toEqual(["Bedroom", "Living Room", "Kitchen"]);
    expect(state.rooms[2]).toEqual({ name: "Kitchen", lamps: ["Kitchen Table", "Kitchen Sink"], lit: 2, of: 2, brightness: 50, white: { min: 2203, max: 6536, now: null }, color: true });
    expect(state.lamps).toHaveLength(7);
    expect(state.lamps.find((lamp) => lamp.name === "Closet")).toEqual({ name: "Closet", on: false, brightness: 100, white: { min: 2203, max: 6536, now: null }, color: false });
    expect(state.looks).toEqual(["Rainbow", "Sunset", "Reading"]);
    expect(state.colors).toContain("warm white");
  });

  test("one lamp, a room, or all: power, brightness, white, color and look", async () => {
    home = await furnished();
    const { screen, lights } = home;
    const set = async (tap: Omit<Extract<Tap, { what: "lights.set" }>, "what">) => {
      lights.frames.length = 0;
      const done = await screen.tap({ what: "lights.set", ...tap });
      return done.ok ? [...new Set(lights.frames.map(({ topic, payload }) => `${topic} ${JSON.stringify(payload)}`))] : done.message;
    };
    expect(await set({ target: { lamp: "Bedroom Left" }, on: true })).toEqual(['Bedroom Left/set {"state":"ON"}']);
    expect(await set({ target: { room: "Kitchen" }, on: true })).toEqual(['Kitchen/set {"state":"ON"}']);
    expect(await set({ target: { room: "Kitchen" }, brightness: 50 })).toEqual(['Kitchen/set {"state":"ON","brightness":127}']);
    // Only what is lit: three of six.
    expect(await set({ target: { all: true }, brightness: 20 })).toEqual(["Bedroom Left", "Kitchen Table", "Kitchen Sink"].map((name) => `${name}/set {"state":"ON","brightness":51}`));
    expect(await set({ target: { lamp: "Kitchen Table" }, kelvin: 2700 })).toEqual(['Kitchen Table/set {"color_temp":370}']);
    // Beyond what the lamp can do is as far as it goes.
    expect(await set({ target: { lamp: "Kitchen Table" }, kelvin: 9000 })).toEqual(['Kitchen Table/set {"color_temp":153}']);
    expect(await set({ target: { lamp: "Kitchen Table" }, color: "red" })).toEqual([expect.stringContaining('Kitchen Table/set {"color":{"x":0.')]);
    expect(await set({ target: { room: "Bedroom" }, look: "Sunset" })).toEqual(['preset/set {"name":"Sunset","group":"Bedroom"}']);
    expect(await set({ target: { all: true }, on: false })).toEqual(['All Lights/set {"state":"OFF"}', 'Closet/set {"state":"OFF"}']);
    expect(await set({ target: { lamp: "Closet" }, color: "red" })).toBe("Closet can't show colors.");
    expect(await set({ target: { all: true }, on: false, brightness: 20 })).toBe("Those don't go together.");
    expect(await set({ target: { lamp: "Closet" }, color: "red", kelvin: 3000 })).toBe("Those don't go together.");
    expect(await set({ target: { room: "Attic" }, on: true })).toMatch(/^No light or group has that name/);
    lights.dead.add("Closet");
    expect(await set({ target: { lamp: "Closet" }, on: true })).toBe("That lamp isn't answering.");
  });

  test("a dragged slider sends few steps and always the last, and off ends it", async () => {
    home = await furnished();
    const { screen, lights } = home;
    await screen.tap({ what: "lights.set", target: { room: "Kitchen" }, on: true });
    await Bun.sleep(40);
    lights.frames.length = 0;
    const done = await Promise.all([10, 20, 30, 40, 50, 60].map((brightness) => screen.tap({ what: "lights.set", target: { room: "Kitchen" }, brightness })));
    expect(done.every((each) => each.ok)).toBe(true);
    expect(lights.frames.map((frame) => frame.payload["brightness"])).toEqual([25, 152]);
    await Bun.sleep(60);
    lights.frames.length = 0;
    const drag = [10, 20].map((brightness) => screen.tap({ what: "lights.set", target: { room: "Kitchen" }, brightness }));
    const off = screen.tap({ what: "lights.set", target: { room: "Kitchen" }, on: false });
    await Promise.all([...drag, off]);
    await Bun.sleep(80);
    expect(lights.frames.map((frame) => frame.payload["state"])).toEqual(["ON", "OFF", "OFF"]);
  });
});

describe("timers", () => {
  test("start, pause, resume, add a minute, cancel", async () => {
    home = await furnished();
    const { screen } = home;
    await screen.open("timers");
    expect(await screen.tap({ what: "timer.start", minutes: 10, label: " Pasta " })).toMatchObject(fine);
    const [timer] = (await screen.panel("timers", (state) => state.timers.length === 1)).timers;
    expect(timer?.label).toBe("Pasta");
    const id = timer?.id ?? "";
    expect(await screen.tap({ what: "timer.pause", timer: id })).toMatchObject(fine);
    const paused = await screen.panel("timers", (state) => state.timers[0]?.pausedLeftMs !== undefined);
    expect(paused.timers[0]?.pausedLeftMs).toBeWithin(599_000, 600_001);
    expect(await screen.tap({ what: "timer.add", timer: id, minutes: 1 })).toMatchObject(fine);
    await screen.panel("timers", (state) => (state.timers[0]?.pausedLeftMs ?? 0) > 658_000);
    // It stands still through a restart, too.
    await home.restart();
    const again = home.screen;
    await again.open("timers");
    await again.panel("timers", (state) => (state.timers[0]?.pausedLeftMs ?? 0) > 658_000);
    expect(await again.tap({ what: "timer.resume", timer: id })).toMatchObject(fine);
    const [running] = (await again.panel("timers", (state) => state.timers[0]?.pausedLeftMs === undefined)).timers;
    expect(Date.parse(running?.endsAt ?? "") - Date.now()).toBeWithin(655_000, 660_001);
    expect((await again.type("how long is left on the pasta timer")).text).toMatch(/^10 minutes and 5\d seconds left on Pasta\.$|^11 minutes left on Pasta\.$/);
    expect(await again.tap({ what: "timer.cancel", timer: id })).toMatchObject(fine);
    await again.panel("timers", (state) => state.timers.length === 0);
    for (const what of ["timer.cancel", "timer.resume"] as const) expect(await again.tap({ what, timer: id })).toMatchObject({ ok: false, message: "That timer is gone." });
  });

  test("of another screen are out of reach", async () => {
    home = await furnished();
    const kitchen = await Screen.open(home.hub.port, { device: "kitchen", token: "a-device-token-only-for-tests-2" });
    await kitchen.tap({ what: "timer.start", minutes: 5 });
    const id = kitchen.latest("timers")?.timers[0]?.id ?? "";
    expect(await home.screen.tap({ what: "timer.cancel", timer: id })).toMatchObject({ ok: false });
    expect(kitchen.latest("timers")?.timers).toHaveLength(1);
    await kitchen.close();
  });
});

describe("agents", () => {
  const question = (text: string, more: object = {}) => ({ requestId: "r1", questions: [{ id: "q1", header: "h", question: text, options: [{ label: "Blue", description: "", value: "blue-1" }], ...more }] });

  test("the list, and one to read", async () => {
    home = await furnished({
      before: ({ t3 }) => {
        t3.add({ threadId: "busy", title: "Write docs", status: "running", said: ["Reading the old ones. Then more."] });
        t3.add({ threadId: "asks", title: "Fix login", waitingForInput: true, said: ["## Done so far\n- **One** thing\n- Two"], questions: [question("Which color?")] });
        t3.add({ threadId: "stuck", title: "Deploy", waitingForInput: true, approvals: 1 });
      },
    });
    const { screen, t3 } = home;
    await screen.open("agents");
    const state = await screen.panel("agents", (each) => each.agents.some((agent) => agent.id === "busy" && agent.summary !== undefined));
    expect(state.connection).toBe("connected");
    expect(state.agents.map((agent) => [agent.id, agent.status, agent.project, agent.summary]).sort()).toEqual([
      ["asks", "needs-you", "bennyecho", "Which color?"], ["busy", "working", "bennyecho", "Reading the old ones."], ["stuck", "needs-you", "bennyecho", "Waiting for your approval in T3 Code."],
    ]);
    // While the panel is open, the last line of a working one keeps up.
    t3.threads.find((thread) => thread.threadId === "busy")?.said.push("Now writing the new ones.");
    await screen.panel("agents", (each) => each.agents.some((agent) => agent.summary === "Now writing the new ones."));
    expect(await screen.tap({ what: "agent.read", agent: "asks" })).toEqual({
      type: "tap.done", id: expect.any(String), ok: true,
      agent: { id: "asks", title: "Fix login", project: "bennyecho", status: "needs-you", text: "Done so far\nOne thing\nTwo", questions: [{ text: "Which color?", choices: ["Blue"], ownWords: true }] },
    });
    expect(await screen.tap({ what: "agent.read", agent: "stuck" })).toMatchObject({ agent: { onlyInT3: "It waits for a permission. That can only be given in T3 Code." } });
    expect(t3.writes).toEqual([]);
  });

  test("answering asks first, and sends exactly that after a yes", async () => {
    home = await furnished({ before: ({ t3 }) => void t3.add({ threadId: "asks", title: "Fix login", waitingForInput: true, questions: [question("Which color?")] }) });
    const { screen, t3 } = home;
    const from = screen.messages.length;
    expect(await screen.tap({ what: "agent.answer", agent: "asks", text: "blue" })).toMatchObject(fine);
    const ask = await screen.next("ask", from);
    expect(ask.question).toBe("The agent on “Fix login” asked: “Which color?” Answer it with: “Blue”. Yes or no?");
    // He reads it out, and nothing is sent until then.
    expect((await screen.unasked(from)).text).toBe(ask.question);
    expect(t3.writes).toEqual([]);
    expect(await screen.tap({ what: "agent.stop", agent: "asks" })).toMatchObject({ ok: false, message: "Answer the other question first." });
    expect((await screen.press(ask, true)).text).toBe("Okay, I answered it.");
    expect(t3.writes).toEqual([{ tool: "t3_pending_request", args: { action: "respond", threadId: "asks", requestId: "r1", answers: { q1: "blue-1" } } }]);
    // Now it asks nothing, so the same tap is a message to it.
    const later = screen.messages.length;
    await screen.tap({ what: "agent.answer", agent: "asks", text: "Go on, please." });
    expect((await screen.next("ask", later)).question).toBe("Tell the agent on “Fix login”: “Go on, please.” Yes or no?");
    expect((await screen.type("no")).text).toBe("Okay, I won't.");
    expect(t3.writes).toHaveLength(1);
  });

  test("stopping asks first; a spoken yes works, a bare stop does not", async () => {
    home = await furnished({ before: ({ t3 }) => (t3.add({ threadId: "busy", title: "Write docs", status: "running" }), t3.add({ threadId: "idle", title: "Old", status: "completed" })) });
    const { screen, t3 } = home;
    const stop = async () => {
      const from = screen.messages.length;
      expect(await screen.tap({ what: "agent.stop", agent: "busy" })).toMatchObject(fine);
      return (await screen.next("ask", from)).question;
    };
    expect(await stop()).toBe("Stop the agent on “Write docs”? Yes or no?");
    expect((await screen.type("stop")).text).toBe("Okay, I won't.");
    expect(t3.writes).toEqual([]);
    await stop();
    expect((await screen.type("yes, stop it")).text).toBe("Okay, I stopped it.");
    expect(t3.writes).toMatchObject([{ tool: "t3_thread_interrupt", args: { threadId: "busy" } }]);
    expect(await screen.tap({ what: "agent.stop", agent: "idle" })).toMatchObject({ ok: false, message: "It isn't working on anything right now." });
    expect(await screen.tap({ what: "agent.stop", agent: "nobody" })).toMatchObject({ ok: false });
    expect(t3.writes).toHaveLength(1);
  });

  test("what can't be read out or answered from here is refused in words", async () => {
    home = await furnished({
      before: ({ t3 }) => {
        t3.add({ threadId: "ok", title: "A", status: "running" });
        t3.add({ threadId: "stuck", title: "B", waitingForInput: true, approvals: 1 });
        t3.add({ threadId: "pick", title: "C", waitingForInput: true, questions: [question("Which?", { allowCustomAnswer: false })] });
      },
    });
    const answer = async (agent: string, text: string) => {
      const done = await home.screen.tap({ what: "agent.answer", agent, text });
      return done.ok ? "ok" : done.message;
    };
    expect(await answer("ok", "see https://example.com/x")).toStartWith("I can't read that out");
    expect(await answer("stuck", "yes")).toBe("It waits for a permission. That can only be given in T3 Code.");
    expect(await answer("pick", "Green")).toBe("It only takes one of its own choices.");
    expect(home.screen.messages.filter((message) => message.type === "ask")).toEqual([]);
    expect(home.t3.writes).toEqual([]);
  });
});

describe("weather", () => {
  test("now and the next hours, asked with a rounded place, and only while it is open", async () => {
    home = await furnished({ waits: { weather: 40 } });
    const { screen, weather } = home;
    await Bun.sleep(60);
    expect(weather.asked).toEqual([]);
    await screen.open("weather");
    const state = await screen.panel("weather", (each) => each.connection === "connected");
    expect(state).toMatchObject({ now: { celsius: -3.4, feelsLike: -7.4, sky: "cloudy", text: "Cloudy", isDay: true, windKmh: 12 }, today: { low: -8.7, high: 1.2 } });
    expect(state.hours).toHaveLength(12);
    expect(state.hours[3]).toMatchObject({ celsius: 3, sky: "snow", rainChance: 60 });
    // Nothing that says whose home it is.
    expect([weather.asked[0]?.searchParams.get("latitude"), weather.asked[0]?.searchParams.get("longitude")]).toEqual(["12.3", "-65.4"]);
    weather.isDown = true;
    const down = await screen.panel("weather", (each) => each.connection === "unreachable");
    expect(down).toMatchObject({ message: "The weather service isn't answering right now.", now: { celsius: -3.4 } });
    screen.send({ type: "panel.close", panel: "weather" });
    await Bun.sleep(30);
    const asked = weather.asked.length;
    await Bun.sleep(100);
    expect(weather.asked).toHaveLength(asked);
  });
});
