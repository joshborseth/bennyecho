import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Gate } from "../src/gate.ts";
import { Lights, toXy } from "../src/lights.ts";
import { silenceLogs } from "../src/log.ts";
import { McpClient, ServiceError, tokenFromFile } from "../src/mcp.ts";
import { Store } from "../src/store.ts";
import { savedT3Token, signIn } from "../src/t3-login.ts";
import { Timers } from "../src/timers.ts";
import { FakeJoshify } from "./fakes/joshify.ts";
import { FakeLights } from "./fakes/lights.ts";
import { FakeT3 } from "./fakes/t3.ts";

silenceLogs();
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0)) await clean();
});
const folder = () => {
  const dir = mkdtempSync(join(tmpdir(), "benny-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const failure = (promise: Promise<unknown>): Promise<ServiceError> =>
  promise.then(
    () => Promise.reject(new Error("It worked.")),
    (error: unknown) => error as ServiceError,
  );

describe("lights", () => {
  const open = async () => {
    const fake = new FakeLights();
    const lights = new Lights(fake.url, { lightRepeat: 20, lightReport: 60, reconnect: 20 });
    cleanups.push(() => lights.stop(), () => fake.stop());
    lights.start();
    await Bun.sleep(20);
    return { fake, lights };
  };
  const sent = (fake: FakeLights) => fake.frames.map(({ topic, payload }) => [topic, payload]);

  test("lists lights, groups and presets, and leaves out the coordinator", async () => {
    const { lights } = await open();
    expect(lights.list()).toMatchObject({
      lights: [{ name: "Desk", on: false, brightness: 100 }, { name: "Bed" }, { name: "Closet" }, { name: "Hall" }],
      groups: [{ name: "Bedroom", lights: ["Desk", "Bed"] }, { name: "Everywhere" }],
      presets: ["Sunset", "Reading"],
    });
  });

  test("a color on dark bulbs is sent again once they are on", async () => {
    const { fake, lights } = await open();
    await lights.set({ target: "desk", brightness: 50, color: "red" });
    await Bun.sleep(150);
    const color = ["Desk/set", { color: toXy("#ff0000") }];
    expect(sent(fake)).toEqual([["Desk/set", { state: "ON", brightness: 127 }], color, color, color]);
    // On its own a color says nothing about power, and never comes with a transition.
    expect(JSON.stringify(fake.frames)).not.toContain("transition");
  });

  test("a newer command cancels the repeats of the one before", async () => {
    const { fake, lights } = await open();
    await lights.set({ target: "Bedroom", power: "on" });
    fake.frames.length = 0;
    await lights.set({ target: "Desk", power: "on" });
    await lights.set({ target: "Desk", power: "off" });
    await Bun.sleep(60);
    expect(sent(fake).at(-1)).toEqual(["Desk/set", { state: "OFF" }]);
    expect(fake.on.has("Desk")).toBe(false);
  });

  test("a wall switch right after a command is not undone by its repeat", async () => {
    const { fake, lights } = await open();
    await lights.set({ target: "Bedroom", power: "on" });
    fake.on.delete("Desk");
    fake.publish("Desk", { state: "OFF", brightness: 254 });
    await Bun.sleep(60);
    expect(fake.on.has("Desk")).toBe(false);
  });

  test("presets go out by name, and only where the bulbs can show them", async () => {
    const { fake, lights } = await open();
    await lights.set({ target: "Bedroom", preset: "sunset" });
    expect(sent(fake)).toEqual([["preset/set", { name: "Sunset", group: "Bedroom" }]]);
    expect((await failure(lights.set({ target: "Hall", preset: "Sunset" }))).message).toBe("Hall can't show Sunset.");
    expect((await failure(lights.set({ target: "Hall", color: "blue" }))).message).toBe("Hall can't show colors.");
  });

  test("no name can reach Zigbee2MQTT's own controls", async () => {
    const { fake, lights } = await open();
    fake.publish("bridge/devices", [...fake.devices, { ...fake.devices[1], friendly_name: "bridge/request/device/remove" }, { ...fake.devices[1], friendly_name: "bridge" }]);
    fake.publish("bridge/groups", [{ friendly_name: "bridge/request/permit_join", members: [{ ieee_address: "0x1" }] }]);
    await Bun.sleep(20);
    for (const target of ["bridge/request/device/remove", "bridge", "bridge/request/permit_join", "Desk/set", "#", "", "constructor"]) {
      expect((await failure(lights.set({ target, power: "on" }))).kind).toBe("refused");
    }
    expect(fake.frames).toEqual([]);
  });

  test("says when they can't be reached, never sends late, and comes back", async () => {
    const { fake, lights } = await open();
    await lights.set({ target: "Desk", power: "on" });
    fake.hangUp();
    await Bun.sleep(5);
    expect((await failure(lights.set({ target: "Desk", power: "off" }))).kind).toBe("unreachable");
    await Bun.sleep(80);
    expect(sent(fake)).toEqual([["Desk/set", { state: "ON" }]]);
    expect((await lights.set({ target: "Desk", power: "off" })).reported).toBe("1 of 1 off");
  });
});

describe("the MCP client", () => {
  const connect = (fake: FakeJoshify | FakeT3, token: string) =>
    new McpClient({ name: "It", url: fake.host.url, token: async () => token });

  test("speaks to the official server, as events and as JSON", async () => {
    const joshify = new FakeJoshify();
    const t3 = new FakeT3();
    cleanups.push(() => joshify.host.stop(), () => t3.host.stop());
    expect(await connect(joshify, joshify.token).call("get_status", {})).toMatchObject({ playing: false, tv: "Open" });
    expect(await connect(t3, "t3-token").call("t3_project_list", {})).toMatchObject({ projects: [{ title: "bennyecho" }, {}, {}] });
  });

  test("tells apart a refusal, a sign-in and a silence", async () => {
    const joshify = new FakeJoshify();
    const t3 = new FakeT3();
    cleanups.push(() => joshify.host.stop(), () => t3.host.stop());
    const client = connect(joshify, joshify.token);
    expect(await failure(client.call("control_playback", { action: "pause" }))).toMatchObject({ kind: "refused", message: "Nothing is queued. Use play_on_tv with songIds from search_music.", isTheirs: true });
    expect(await failure(client.call("control_playback", { action: "explode" }))).toMatchObject({ kind: "refused" });
    expect(await failure(connect(t3, "t3-token").call("t3_thread_list", {}))).toMatchObject({ kind: "refused", message: "Pass projectId or allProjects." });
    expect(await failure(connect(joshify, "wrong").call("get_status", {}))).toMatchObject({ kind: "auth" });
    joshify.playMs = 5_000;
    expect(await failure(client.call("play_on_tv", {}, { timeoutMs: 40 }))).toMatchObject({ kind: "unreachable" });
    expect(await failure(client.call("play_on_tv", {}, { signal: AbortSignal.timeout(20) }))).toMatchObject({ kind: "unreachable" });
  });

  test("a restarted server gets the call once", async () => {
    const joshify = new FakeJoshify();
    cleanups.push(() => joshify.host.stop());
    const client = connect(joshify, joshify.token);
    await client.call("get_status", {});
    joshify.host.restart();
    await client.call("add_to_queue", { songs: ["a"], placement: "next" });
    expect(joshify.calls.filter(({ tool }) => tool === "add_to_queue")).toHaveLength(1);
  });

  test("never carries its token to another address", async () => {
    let stolen: string | null = null;
    const thief = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => ((stolen = request.headers.get("authorization")), new Response("{}")) });
    const middle = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.redirect(`http://127.0.0.1:${thief.port}/mcp`, 307) });
    cleanups.push(() => thief.stop(true), () => middle.stop(true));
    const client = new McpClient({ name: "It", url: `http://127.0.0.1:${middle.port}/mcp`, token: async () => "secret" });
    expect((await failure(client.call("x", {}))).kind).toBe("unreachable");
    expect(stolen).toBeNull();
  });

  test("a missing or broken token file says so, without its content", async () => {
    const path = join(folder(), "token");
    expect((await failure(tokenFromFile("Joshify", path)())).message).toBe("Joshify has no token yet.");
    await Bun.write(path, "two words\nand lines");
    expect((await failure(tokenFromFile("Joshify", path)())).message).toBe("The token file for Joshify is not usable.");
  });
});

describe("signing in to T3 Code", () => {
  test("through the browser, and the token stays private and at its address", async () => {
    const t3 = new FakeT3();
    cleanups.push(() => t3.host.stop());
    const file = join(folder(), "deep", "t3-token.json");
    const until = await signIn(t3.host.url, file, { open: (link) => void fetch(link) });
    expect(until.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(await savedT3Token(t3.host.url, file)()).toBe("signed-in-token");
    expect((await failure(savedT3Token("https://elsewhere.example/mcp", file)())).kind).toBe("auth");
    expect(await new McpClient({ name: "T3", url: t3.host.url, token: savedT3Token(t3.host.url, file) }).call("t3_project_list", {})).toBeDefined();
  });

  test("by pasting the last address, from another computer", async () => {
    const t3 = new FakeT3();
    cleanups.push(() => t3.host.stop());
    const file = join(folder(), "t3-token.json");
    let paste = (_: string) => {};
    const pasted = new Promise<string>((resolve) => (paste = resolve));
    await signIn(t3.host.url, file, {
      open: (link) => void fetch(link, { redirect: "manual" }).then((response) => paste(response.headers.get("location") ?? "")),
      pasted,
    });
    expect(await savedT3Token(t3.host.url, file)()).toBe("signed-in-token");
  });

  test("an answer to another sign-in is refused, and so is plain http", async () => {
    const t3 = new FakeT3();
    cleanups.push(() => t3.host.stop());
    const file = join(folder(), "t3-token.json");
    const pasted = Promise.resolve("http://127.0.0.1:1/callback?code=stolen&state=other");
    expect((await failure(signIn(t3.host.url, file, { open: () => {}, pasted }))).message).toContain("another sign-in");
    expect((await failure(signIn("http://100.64.0.1/mcp", file, { open: () => {} }))).message).toContain("https");
    expect(await Bun.file(file).exists()).toBe(false);
  });
});

describe("what is kept", () => {
  test("only this user can read it, and timers that ended long ago stay quiet", async () => {
    const dir = join(folder(), "data");
    const gate = new Gate({ answerMs: 1, letterMs: 0, minConfidence: 0, settleMs: 0 });
    const store = new Store(dir, gate);
    expect(statSync(join(dir, "benny.sqlite")).mode & 0o777).toBe(0o600);
    const now = Date.now();
    store.saveTimer({ id: "old", device: "echo", label: null, pausedLeft: null, startedAt: 0, endsAt: now - 600_000 });
    store.saveTimer({ id: "just", device: "echo", label: null, pausedLeft: null, startedAt: 0, endsAt: now - 1_000 });
    store.saveTimer({ id: "later", device: "echo", label: null, pausedLeft: null, startedAt: 0, endsAt: now + 60_000 });
    const rung: string[] = [];
    const timers = new Timers(store, 1_000, { changed: () => {}, done: (timer) => rung.push(timer.id) });
    timers.resume();
    await Bun.sleep(10);
    expect(rung).toEqual(["just"]);
    expect(store.timers().map((timer) => timer.id)).toEqual(["later"]);
    timers.stop();
    store.close();
  });
});
