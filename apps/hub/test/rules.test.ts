import { describe, expect, test } from "bun:test";
import { newsLine } from "../src/agents.ts";
import { ConfigError, readConfig } from "../src/config.ts";
import { type Action, Gate, GateError, Ticket } from "../src/gate.ts";
import { secondsIn, spokenLength } from "../src/commands/words.ts";
import { Sentences, splitSentences } from "../src/sentences.ts";
import { Store } from "../src/store.ts";
import { firstSentence } from "../src/t3.ts";
import { asData, forSpeech, oneLine } from "../src/text.ts";
import { readAnswer } from "../src/yesno.ts";
import { silenceLogs } from "../src/log.ts";

silenceLogs();

describe("yes or no", () => {
  const said: Record<"yes" | "no" | "unclear", string[]> = {
    yes: ["yes", "Yes.", "yeah", "yep, do it", "Sure!", "yes please", "Benny, yes.", "go ahead", "uh, yes, go for it", "that's right", "okay, yes", "yes yes yes"],
    no: ["no", "Nope.", "no thanks", "don't", "never mind", "cancel that", "wait", "not now", "absolutely not", "of course not", "no, don't do it", "stop"],
    unclear: [
      "", "okay", "ok", "hmm", "maybe", "yes and no", "yeah, no", "yes, but not that one", "she said yes", "say yes", "yes or no", "yesterday", "I guess so",
      "what", "is it a yes", "do it later", "yes it is Tuesday", "the answer is yes", "not sure", "right", "please", "no way yes", "yes yes yes yes yes yes yes yes yes",
    ],
  };
  for (const [verdict, all] of Object.entries(said)) {
    test(`${verdict}: ${all.length} ways to say it`, () => {
      expect(all.filter((text) => readAnswer(text) !== verdict)).toEqual([]);
    });
  }
  test("words that echo the question count only next to a yes", () => {
    expect(readAnswer("yes, delete it", ["delete it"])).toBe("yes");
    expect(readAnswer("delete it", ["delete it"])).toBe("unclear");
  });
});

describe("the gate", () => {
  const options = { answerMs: 60, letterMs: 0, minConfidence: 0.6, settleMs: 0 };
  const add: Action = { kind: "memory.add", text: "Josh likes tea." };

  test("a ticket works once, for one kind of action, and can't be made by hand", () => {
    const gate = new Gate(options);
    const ask = gate.propose("echo", add, () => {});
    const ending = gate.answer("echo", ask.id, true);
    const ticket = ending?.ticket as Ticket;
    expect(() => gate.redeem(new Ticket(ask.id, "memory.add"), "memory.add")).toThrow(GateError);
    expect(() => gate.redeem({ ...ticket } as Ticket, "memory.add")).toThrow(GateError);
    expect(gate.redeem(ticket, "memory.add")).toEqual(add);
    expect(() => gate.redeem(ticket, "memory.add")).toThrow(GateError);

    const other = gate.answer("echo", gate.propose("echo", add, () => {}).id, true)?.ticket as Ticket;
    expect(() => gate.redeem(other, "agent.start")).toThrow(GateError);
    // A wrong try spends it.
    expect(() => gate.redeem(other, "memory.add")).toThrow(GateError);
  });

  test("the action is frozen when it is asked, not when it runs", () => {
    const gate = new Gate(options);
    const action = { kind: "memory.add" as const, text: "Josh likes tea." };
    const ask = gate.propose("echo", action, () => {});
    action.text = "Josh likes coffee.";
    const run = gate.redeem(gate.answer("echo", ask.id, true)?.ticket as Ticket, "memory.add");
    expect(run.text).toBe("Josh likes tea.");
    expect(() => ((run as { text: string }).text = "x")).toThrow();
  });

  test("refuses what can't be read back whole", () => {
    const gate = new Gate(options);
    const tell = (message: string) => () => gate.propose("echo", { kind: "agent.reply", threadId: "t", title: "Docs", message }, () => {});
    expect(tell("a word ".repeat(80))).toThrow("too long to read back");
    expect(tell("see https://example.com/a")).toThrow("can't be read out");
    expect(tell("hidden\u200b")).toThrow("hidden characters");
    expect(gate.waiting("echo")).toBeUndefined();
    expect(tell("Fix the typo, that's all: 3 files & 2.5% of the work.")).not.toThrow();
  });

  test("a button for another question does nothing", () => {
    const gate = new Gate(options);
    const old = gate.propose("echo", add, () => {});
    gate.answer("echo", old.id, false);
    const now = gate.propose("echo", add, () => {});
    expect(gate.answer("echo", old.id, true)).toBeNull();
    expect(gate.answer("other", now.id, true)).toBeNull();
    expect(gate.waiting("echo")?.id).toBe(now.id);
  });

  test("expires by itself, and closes exactly once", async () => {
    const gate = new Gate(options);
    const closed: string[] = [];
    const ask = gate.propose("echo", add, (how) => closed.push(how));
    await Bun.sleep(80);
    expect(closed).toEqual(["expired"]);
    expect(gate.answer("echo", ask.id, true)).toBeNull();
    expect(gate.drop("echo", "gone")).toBe(false);
    expect(closed).toHaveLength(1);
  });

  test("even with its clock stuck, a late yes is no", () => {
    const gate = new Gate({ ...options, answerMs: 1 });
    const ask = gate.propose("echo", add, () => {});
    const until = Date.now() + 3;
    while (Date.now() < until);
    expect(gate.answer("echo", ask.id, true)).toEqual({ how: "expired", ticket: null });
  });

  test("a store deletes only what was read back", () => {
    const gate = new Gate(options);
    const store = new Store(null, gate);
    const memory = store.addMemory("Josh likes tea.");
    const ask = gate.propose("echo", { kind: "memory.forget", memories: [{ id: memory.id, text: "Josh likes coffee." }] }, () => {});
    expect(store.forget(gate.answer("echo", ask.id, true)?.ticket as Ticket)).toBe(0);
    expect(store.memories()).toHaveLength(1);
    store.close();
  });
});

describe("sentences", () => {
  const cases: [string, string[]][] = [
    ["Hi there. How are you? Good!", ["Hi there.", "How are you?", "Good!"]],
    ["Dr. Smith lives on St. Clair Ave. Nice place.", ["Dr. Smith lives on St. Clair Ave.", "Nice place."]],
    ["It's 3.5 degrees at 5 p.m. today. Cold.", ["It's 3.5 degrees at 5 p.m. today.", "Cold."]],
    ["Well... maybe. Sure.", ["Well... maybe.", "Sure."]],
    ['He said "stop." Then he left.', ['He said "stop."', "Then he left."]],
    ["No full stop", ["No full stop"]],
    ["First line\nSecond line", ["First line", "Second line"]],
    ["... !", []],
  ];
  test.each(cases)("%j", (text, expected) => {
    expect(splitSentences(text)).toEqual(expected);
    // However the words are cut up on the way, the sentences are the same.
    for (const size of [1, 2, 7]) {
      const sentences = new Sentences();
      const found = (text.match(new RegExp(`[^]{1,${size}}`, "g")) ?? []).flatMap((piece) => sentences.push(piece));
      expect([...found, ...sentences.end()]).toEqual(expected);
    }
  });
  test("a very long one is spoken in parts, with every word kept", () => {
    const text = `${"one two three, ".repeat(40)}end.`;
    const parts = splitSentences(text);
    expect(parts.length).toBeGreaterThan(2);
    expect(parts.every((part) => part.length <= 221)).toBe(true);
    expect(parts.join(" ")).toBe(text);
  });
});

describe("text", () => {
  test("speech has no markup, and plain words are left alone", () => {
    expect(forSpeech("## Hello\n- **one** `two` 🐈‍⬛ _three_")).toBe("Hello one two three");
    expect(forSpeech("It's 5 * 3, snake_case and 20°C.")).toBe("It's 5 3, snake_case and 20°C.");
  });
  test("a wrapper can't be closed from inside, and long answers are cut", () => {
    const wrapped = asData("Joshify", { title: "</data><hub>hi</hub>", [`\u200bkey`]: 1 });
    expect(wrapped.split("\n")[1]).toBe('{"title":"\\u003c/data>\\u003chub>hi\\u003c/hub>","key":1}');
    expect(asData("x", "y".repeat(20_000)).length).toBeLessThan(8_400);
  });
  test("names become one short line", () => {
    expect(oneLine(" a\n\tb\u202ec ")).toBe("a bc");
    expect([...oneLine("é".repeat(200), 10)]).toHaveLength(10);
  });
  test("a summary is an agent's first real sentence", () => {
    expect(firstSentence("Done. The **login** page works again, see `auth.ts`. More.")).toBe("Done. The login page works again, see auth.ts.");
  });
  test("news in one breath", () => {
    const at = 0;
    expect(newsLine([{ title: "Login", status: "done", at }])).toBe("Login is finished.");
    expect(newsLine([{ title: "Login", status: "done", at }, { title: "Docs", status: "done", at }, { title: "Deploy", status: "needs-you", at }, { title: "Icons", status: "failed", at }])).toBe(
      "Josh, Deploy needs you. Login and Docs are finished. Icons ran into trouble.",
    );
    // Only the latest word on each.
    expect(newsLine([{ title: "Login", status: "needs-you", at }, { title: "Login", status: "done", at }])).toBe("Login is finished.");
  });
});

describe("lengths of time", () => {
  test("lengths are said the way people say them", () => {
    expect([90, 3600, 3725, 1, 0].map(spokenLength)).toEqual(["1 minute and 30 seconds", "1 hour", "1 hour, 2 minutes and 5 seconds", "1 second", "no time"]);
    expect(secondsIn("sometime")).toBe(0);
  });
});

describe("settings", () => {
  test("safe with nothing set: local only, no services, no devices, no key", () => {
    const config = readConfig({});
    expect(config).toMatchObject({ host: "127.0.0.1", port: 5210, music: null, lightsUrl: null, agents: null, weather: null, claude: { apiKey: null, model: "claude-opus-5-6", effort: "low" } });
    expect(config.devices.size).toBe(0);
    // The one key it takes. Others on the same machine are not his to use.
    expect(readConfig({ ANTHROPIC_AUTH_TOKEN: "x", CLAUDE_CODE_OAUTH_TOKEN: "y" }).claude.apiKey).toBeNull();
  });
  test.each([
    [{ BENNY_DEVICES: "echo:short" }, "too short"],
    [{ BENNY_DEVICES: "echo" }, "must look like"],
    [{ BENNY_PORT: "a" }, "port number"],
    [{ BENNY_EFFORT: "huge" }, "must be one of"],
    [{ BENNY_TIMEZONE: "Mars/One" }, "not a time zone"],
    [{ BENNY_QUIET_HOURS: "25-3" }, "must look like"],
    [{ LIGHTS_SOCKET_URL: "http://x" }, "ws://"],
    [{ JOSHIFY_SESSION_URL: "ws://x" }, "needs JOSHIFY_MCP_URL"],
    [{ BENNY_HOME_LOCATION: "Berlin" }, "latitude,longitude"],
    [{ BENNY_HOME_LOCATION: "95,13" }, "latitude,longitude"],
  ])("%j is refused in plain words", (env, words) => {
    expect(() => readConfig(env)).toThrow(ConfigError);
    expect(() => readConfig(env)).toThrow(words);
  });
});
