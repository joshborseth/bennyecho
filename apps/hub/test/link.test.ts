import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type Home, openHome, Screen, TOKEN } from "./home.ts";

let home: Home;
beforeEach(async () => {
  home = await openHome();
});
afterEach(async () => {
  expect(home.claude.complaints).toEqual([]);
  await home.stop();
});

describe("the door", () => {
  test.each([
    ["a wrong token", { token: "wrong" }],
    ["no token", { token: "" }],
    ["an unknown device", { device: "stranger" }],
    ["another device's token", { token: `${TOKEN}-2` }],
    ["an inherited name", { device: "__proto__" }],
  ])("%s is turned away", async (_, hello) => {
    const screen = await Screen.open(home.hub.port, hello);
    await screen.until(() => screen.closed);
    expect(screen.messages).toEqual([{ type: "denied", reason: "I don't know this screen. Check its device token." }]);
  });

  test("another version, silence and early messages get nowhere", async () => {
    const old = await Screen.open(home.hub.port, { version: 2 as 1 });
    await old.until(() => old.closed);
    expect(old.latest("denied")?.reason).toContain("different versions");
    const quiet = await Screen.open(home.hub.port, null);
    quiet.send({ type: "text", turn: "t", text: "hello?" });
    quiet.sendRaw(new Uint8Array(100));
    await quiet.until(() => quiet.closed);
    expect(quiet.messages).toEqual([{ type: "denied", reason: "No hello came." }]);
    expect(home.claude.requests).toHaveLength(0);
  });

  test("nonsense is dropped, and the talk goes on", async () => {
    const { screen, claude } = home;
    claude.script = () => "Fine.";
    for (const junk of ["", "{", "null", '{"type":"text"}', '{"type":"sudo"}', JSON.stringify({ type: "text", turn: "x", text: "y".repeat(5000) })]) screen.sendRaw(junk);
    screen.sendRaw(new Uint8Array(5000));
    expect((await screen.type("still there?")).text).toBe("Fine.");
    expect(claude.requests).toHaveLength(1);
  });

  test("answers its health check, and nothing else over plain http", async () => {
    const at = (path: string) => fetch(`http://127.0.0.1:${home.hub.port}${path}`);
    expect(await (await at("/health")).json()).toEqual({ ok: true, brain: true });
    expect((await at("/")).status).toBe(404);
    expect((await at("/link")).status).toBe(426);
  });
});

describe("coming back", () => {
  test("the conversation goes on where it was, even after a cut in the middle of an answer", async () => {
    const { claude, hub } = home;
    claude.script = () => ({ blocks: ["The secret word is marmalade. " + "And so on and on. ".repeat(50)], tokenMs: 10 });
    const from = home.screen.messages.length;
    home.screen.send({ type: "text", turn: "t", text: "tell me the secret word" });
    await home.screen.next("say", from);
    await Bun.sleep(10);
    await home.screen.close();
    home.screen = await Screen.open(hub.port);
    await home.screen.next("mood", 0);
    expect(home.screen.messages.map((message) => message.type)).toEqual(["welcome", "timers", "music", "agents", "mood"]);
    claude.script = ({ everything }) => (everything.includes("tell me the secret word") && everything.includes("marmalade") ? "Marmalade." : "What word?");
    expect((await home.screen.type("what was it")).text).toBe("Marmalade.");
  });

  test("a second screen with the same name takes over, and the first is told", async () => {
    const { screen, hub, claude } = home;
    claude.script = () => "Here.";
    const second = await Screen.open(hub.port);
    await screen.until(() => screen.closed);
    expect(screen.latest("denied")?.reason).toBe("Another screen took over this name.");
    expect((await second.type("hi")).text).toBe("Here.");
    home.screen = second;
  });

  test("twenty quick reconnects leave one working screen", async () => {
    const { hub, claude } = home;
    claude.script = () => "Here.";
    for (let i = 0; i < 20; i++) {
      const screen = await Screen.open(hub.port);
      screen.send({ type: "listen.start", turn: `r${i}` });
      if (i % 2 === 0) await screen.close();
    }
    home.screen = await Screen.open(hub.port);
    expect((await home.screen.speak("hi")).text).toBe("Here.");
  });

  test("two devices have a conversation each", async () => {
    const { screen, hub, claude } = home;
    claude.script = ({ everything }) => (everything.includes("blue") ? "Blue." : "I don't know.");
    const kitchen = await Screen.open(hub.port, { device: "kitchen", token: `${TOKEN}-2` });
    await screen.type("my color is blue");
    expect((await kitchen.type("what is my color")).text).toBe("I don't know.");
    expect((await screen.type("what is my color")).text).toBe("Blue.");
  });
});

describe("a new conversation", () => {
  test("starts after a while, with a recap and the memories", async () => {
    await home.stop();
    home = await openHome({ waits: { conversation: 50 } });
    const { claude, screen } = home;
    claude.script = () => "Critter Crunch.";
    await screen.type("what do you want for lunch");
    await Bun.sleep(80);
    let note = "";
    claude.script = (seen) => {
      note = seen.note;
      return "Yes.";
    };
    await screen.type("still?");
    expect(claude.requests.at(-1)?.messages).toHaveLength(1);
    expect(note).toContain('- Josh: "what do you want for lunch" You: "Critter Crunch."');
  });

  test("Claude reads who he is ahead of time, once", async () => {
    const { claude, screen } = home;
    await screen.until(() => claude.warmups === 1);
    for (let i = 0; i < 3; i++) await screen.speak("hi");
    expect(claude.warmups).toBe(1);
  });
});
