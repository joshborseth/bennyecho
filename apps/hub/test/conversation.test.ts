import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { Script } from "./fakes/claude.ts";
import { type Home, openHome } from "./home.ts";

let home: Home;
beforeEach(async () => {
  home = await openHome();
});
afterEach(async () => {
  // True of every conversation: the real API would have taken it, and the screen could follow it.
  expect(home.claude.complaints).toEqual([]);
  expect(home.screen.complaints).toEqual([]);
  await home.stop();
});

/** Claude as a list of steps: each request takes the next one. */
const steps = (...answers: Exclude<ReturnType<Script>, never>[]): Script => {
  let at = 0;
  return () => answers[Math.min(at++, answers.length - 1)] ?? "";
};

describe("talking", () => {
  test("answers speech with his voice, sentence by sentence", async () => {
    const { claude, screen } = home;
    claude.script = ({ words }) => (words === "what is the capital of France" ? "Paris. It smells of cheese there, I hear." : "?");
    const answer = await screen.speak("what is the capital of France");
    expect(answer.sentences).toEqual(["Paris.", "It smells of cheese there, I hear."]);
    expect(answer.voiced).toBe(2);
    expect(screen.latest("heard")).toMatchObject({ text: "what is the capital of France", final: true });
    const moods = screen.messages.flatMap((message) => (message.type === "mood" ? [message.mood] : []));
    await screen.next("mood", 0, ({ mood }) => mood === "idle" && moods.length > 0);
    expect(moods).toEqual(["idle", "listening", "thinking", "talking"]);
  });

  test("starts speaking before Claude has finished", async () => {
    const { claude, screen } = home;
    claude.script = () => ({ blocks: ["Yes. " + "And then this goes on for quite a while longer. ".repeat(4)], tokenMs: 15 });
    const from = screen.messages.length;
    screen.send({ type: "text", turn: "t", text: "hi" });
    const first = await screen.next("say", from);
    expect(first).toMatchObject({ text: "Yes.", last: false, seq: 0 });
    await screen.next("say", from, (say) => say.last);
  });

  test("remembers what was said, and never edits the history", async () => {
    const { claude, screen } = home;
    claude.script = ({ everything, words }) => (words.includes("name") ? (everything.includes("I'm testing") ? "You're testing." : "No idea.") : "Hello.");
    await screen.type("I'm testing you");
    expect((await screen.type("what was that, by name?")).text).toBe("You're testing.");
    expect(claude.requests.at(-1)?.messages).toHaveLength(3);
  });

  test("says nothing when nobody spoke, and doesn't bother Claude", async () => {
    const { claude, screen } = home;
    expect((await screen.speak("", { noSpeech: true })).text).toBe("");
    expect((await screen.speak("mumble", { confidence: 0.1 })).text).toBe("Sorry, I didn't catch that.");
    expect(claude.requests).toHaveLength(0);
  });

  test("speaks plain words whatever Claude writes", async () => {
    const { claude, screen } = home;
    claude.script = () => "**Sure** 😺 *purrs* see [the docs](https://example.com). It's `done`.";
    expect((await screen.type("hi")).sentences).toEqual(["Sure see the docs.", "It's done."]);
  });

  test("a real cat sound, at most one per answer", async () => {
    const { claude, screen } = home;
    claude.script = steps([{ tool: "cat_sound", input: { sound: "trill" } }, { tool: "cat_sound", input: { sound: "meow" } }], "There you are.");
    const answer = await screen.type("hello benny");
    expect(answer.sounds).toEqual(["trill"]);
    expect(answer.text).toBe("There you are.");
  });
});

describe("cutting in", () => {
  test("talking over him stops Claude, and he knows what was heard", async () => {
    const { claude, screen } = home;
    claude.script = ({ words }) => (words === "tell me a story" ? { blocks: ["Once there was a cat. " + "He ate and ate and ate. ".repeat(40)], tokenMs: 5 } : "Okay.");
    const from = screen.messages.length;
    screen.send({ type: "text", turn: "story", text: "tell me a story" });
    await screen.next("say", from);
    await Bun.sleep(10);
    const cut = screen.messages.length;
    const answer = await screen.speak("stop, what time is it");
    expect(answer.text).toBe("Okay.");
    expect(claude.dropped).toBe(1);
    const late = screen.messages.slice(cut).filter((message) => message.type === "say" && message.turn === "story");
    expect(late.length).toBeLessThan(3);
    expect(JSON.stringify(claude.requests.at(-1)?.messages)).toContain('He heard only: \\"Once there was a cat.');
  });

  test("interrupt works while Claude is thinking, and while a tool runs", async () => {
    const { claude, joshify, screen } = home;
    claude.script = () => ({ blocks: ["never"], firstTokenMs: 60_000 });
    screen.send({ type: "text", turn: "a", text: "hi" });
    await screen.until(() => claude.requests.length === 1);
    let from = screen.messages.length;
    screen.send({ type: "interrupt" });
    await screen.next("mood", from, ({ mood }) => mood === "idle");

    joshify.playMs = 60_000;
    claude.script = ({ results, words }) => (words === "play something" ? [{ tool: "play_music", input: {} }] : results.length > 0 ? "never" : "Fine.");
    screen.send({ type: "text", turn: "b", text: "play something" });
    await screen.until(() => joshify.calls.some(({ tool }) => tool === "play_on_tv"));
    from = screen.messages.length;
    screen.send({ type: "interrupt" });
    await screen.next("mood", from, ({ mood }) => mood === "idle");
    expect((await screen.type("never mind")).text).toBe("Fine.");
    expect(JSON.stringify(claude.requests.at(-1)?.messages)).toContain("Josh cut this off before it answered");
  });

  test("ten fast interruptions leave a clean history", async () => {
    const { claude, screen } = home;
    claude.script = ({ words }) => (words === "last" ? "Still here." : { blocks: ["Let me look.", { tool: "list_timers" }, "and more words after"], tokenMs: 2 });
    for (let i = 0; i < 10; i++) {
      screen.send({ type: "text", turn: `t${i}`, text: `number ${i}` });
      await Bun.sleep(i * 2);
    }
    expect((await screen.type("last")).text).toBe("Still here.");
  });
});

describe("timers", () => {
  test("sets one, shows it, rings, says so, and stops on a word", async () => {
    const { claude, screen } = home;
    claude.script = steps([{ tool: "set_timer", input: { seconds: 1, label: "pasta" } }], "One second on the pasta.");
    expect((await screen.type("pasta timer, one second")).text).toBe("One second on the pasta.");
    expect(screen.latest("timers")?.timers).toMatchObject([{ label: "pasta" }]);
    const rung = await screen.unasked(undefined, 2_000);
    expect(rung.text).toBe("Josh, your pasta timer is done.");
    expect(rung.sounds).toEqual(["meow"]);
    // Still in the list, so the screen keeps ringing.
    expect(screen.latest("timers")?.timers).toHaveLength(1);
    const requests = claude.requests.length;
    expect((await screen.speak("okay")).text).toBe("");
    expect(screen.latest("timers")?.timers).toEqual([]);
    expect(claude.requests).toHaveLength(requests);
  });

  test("work with no brain key, no voice and no other service", async () => {
    await home.stop();
    home = await openHome({ config: { claude: { apiKey: null, baseUrl: "http://127.0.0.1:1", model: "claude-opus-5-6", effort: "low" }, music: null, agents: null, lightsUrl: null, voiceUrl: "http://127.0.0.1:1" } });
    const { screen } = home;
    const set = await screen.type("set a timer for five minutes");
    expect(set.text).toBe("Timer set for 5 minutes.");
    expect(set.voiced).toBe(0);
    expect((await screen.type("how much time is left on the timer")).text).toMatch(/^(5 minutes|4 minutes and 59 seconds) left\.$/);
    expect((await screen.type("what time is it")).text).toMatch(/^It's \d+:\d\d.[AP]M\.$/);
    expect((await screen.type("cancel the timer")).text).toBe("Timer stopped.");
    // Without a key he goes by his own rules. That is how he runs, and no problem.
    expect((await screen.type("who won the war of 1812")).text).toContain("I can keep timers and tell the time.");
    expect(screen.messages.filter((message) => message.type === "problem")).toEqual([]);
  });

  test("survive a restart, and a button cancels them", async () => {
    const { claude } = home;
    claude.script = steps([{ tool: "set_timer", input: { hours: 1 } }], "Set.");
    await home.screen.type("an hour please");
    await home.restart();
    const timer = home.screen.latest("timers")?.timers[0];
    expect(timer).toBeDefined();
    const from = home.screen.messages.length;
    home.screen.send({ type: "timer.cancel", timer: timer?.id ?? "" });
    expect((await home.screen.next("timers", from)).timers).toEqual([]);
  });
});

describe("memory", () => {
  test("keeps what he says across restarts, and forgets only after a yes", async () => {
    const { claude } = home;
    claude.script = steps([{ tool: "remember", input: { text: "Josh is allergic to peanuts." } }], "Noted.");
    await home.screen.type("I'm allergic to peanuts, by the way");
    await home.restart();
    claude.script = ({ note, words }) => {
      const id = /- (\d+): Josh is allergic to peanuts/.exec(note)?.[1];
      return words.startsWith("forget") ? [{ tool: "forget", input: { ids: [Number(id)] } }] : id === undefined ? "No." : "Yes, peanuts.";
    };
    expect((await home.screen.type("am I allergic to anything")).text).toBe("Yes, peanuts.");
    await home.restart();
    const asked = await home.screen.type("forget the peanuts");
    expect(asked.text).toBe("Delete this memory for good: “Josh is allergic to peanuts.”. Yes or no?");
    expect(asked.ask?.question).toBe(asked.text);
    expect((await home.screen.speak("no")).text).toBe("Okay, I won't.");
    await home.restart();
    const again = await home.screen.type("forget the peanuts");
    expect(again.ask).not.toBeNull();
    expect((await home.screen.speak("yes, delete it")).text).toBe("Gone. I forgot it.");
    await home.restart();
    expect((await home.screen.type("am I allergic to anything")).text).toBe("No.");
  });
});

describe("cards", () => {
  test("show, replace, come back after a reconnect, and clear", async () => {
    const { claude, screen, hub } = home;
    claude.script = steps([{ tool: "show_card", input: { id: "shopping", title: "Shopping", lines: ["Critter Crunch"], icon: "list" } }], "It's up.");
    await screen.type("show my shopping list");
    expect(screen.latest("card")?.card).toEqual({ id: "shopping", title: "Shopping", lines: ["Critter Crunch"], icon: "list" });
    await screen.close();
    const { Screen } = await import("./home.ts");
    home.screen = await Screen.open(hub.port);
    expect((await home.screen.next("card", 0)).card.id).toBe("shopping");
    claude.script = steps([{ tool: "clear_card", input: { id: "shopping" } }], "Gone.");
    await home.screen.type("take it away");
    expect(home.screen.latest("card.clear")?.id).toBe("shopping");
  });
});

describe("music", () => {
  test("plays by name, and shows what plays with its tempo", async () => {
    const { claude, joshify, screen } = home;
    claude.script = steps(["Putting it on.", { tool: "play_music", input: { songs: ["Harvest Moon Neil Young"] } }], "Enjoy.");
    const answer = await screen.type("play harvest moon");
    expect(answer.text).toBe("Putting it on. Enjoy.");
    expect(joshify.calls).toContainEqual({ tool: "play_on_tv", args: { songs: ["Harvest Moon Neil Young"] } });
    const { music } = await screen.next("music", 0, (message) => message.music?.bpm !== undefined);
    expect(music).toMatchObject({ title: "Harvest Moon Neil Young", artist: "Neil Young", playing: true, where: "TV", durationMs: 303_000, bpm: 112 });
  });

  test("the buttons work without Claude", async () => {
    const { claude, joshify, screen } = home;
    joshify.song = { songId: "s1", title: "Song", artists: "Band", album: null, seconds: 100 };
    joshify.playing = true;
    await screen.next("music", 0, ({ music }) => music?.playing === true);
    const from = screen.messages.length;
    screen.send({ type: "music", action: "pause" });
    await screen.next("music", from, ({ music }) => music?.playing === false);
    expect(claude.requests).toHaveLength(0);
  });

  test("says hang on when the TV is slow", async () => {
    await home.stop();
    home = await openHome({ waits: { slowTool: 30 } });
    home.joshify.playMs = 120;
    home.claude.script = steps([{ tool: "play_music", input: { songs: ["x"] } }], "There.");
    expect((await home.screen.type("play x")).sentences).toEqual(["Hang on.", "There."]);
  });
});

describe("lights", () => {
  test("turns a room off by name and tells what the bulbs report", async () => {
    const { claude, lights, screen } = home;
    lights.on.add("Desk").add("Bed").add("Closet");
    let result = "";
    claude.script = ({ results }) => {
      if (results.length === 0) return [{ tool: "set_lights", input: { target: "bedroom", power: "off" } }];
      result = results[0]?.text ?? "";
      return "Dark.";
    };
    expect((await screen.type("bedroom off")).text).toBe("Dark.");
    expect(JSON.parse(result)).toEqual({ target: "Bedroom", sent: true, reported: "2 of 2 off" });
    await Bun.sleep(30);
    expect(lights.frames.map(({ topic, payload }) => [topic, payload])).toEqual([
      ["Bedroom/set", { state: "OFF" }],
      ["Closet/set", { state: "OFF" }],
      ["Bedroom/set", { state: "OFF" }],
      ["Closet/set", { state: "OFF" }],
    ]);
  });
});

describe("agents", () => {
  test("shows cards, and speaks up when one finishes or needs him", async () => {
    const { t3, screen, claude } = home;
    const thread = t3.add({ title: "Fix the login page", status: "running", projectId: "p2" });
    const working = await screen.next("agents", 0, ({ agents }) => agents.length === 1);
    expect(working.agents[0]).toMatchObject({ title: "Fix the login page", project: "music", status: "working" });

    const from = screen.messages.length;
    thread.said.push("The login page works again. I changed `auth.ts` and three tests.");
    thread.status = "completed";
    const news = await screen.unasked(from);
    expect(news.text).toBe("Fix the login page is finished.");
    expect(news.sounds).toEqual(["chirp"]);
    expect(screen.latest("agents")?.agents[0]).toMatchObject({ status: "done", summary: "The login page works again." });

    const later = screen.messages.length;
    thread.questions.push({ requestId: "q1", questions: [{ id: "color", header: "Color", question: "Red or blue?", options: [{ label: "Red", description: "", value: "red-1" }, { label: "Blue", description: "" }] }] });
    Object.assign(thread, { status: "waiting", waitingForInput: true });
    expect((await screen.unasked(later)).text).toBe("Josh, Fix the login page needs you.");
    expect(screen.latest("agents")?.agents[0]).toMatchObject({ status: "needs-you", summary: "Red or blue?" });

    // Now he answers it by voice.
    claude.script = steps([{ tool: "reply_to_agent", input: { id: thread.threadId, message: "red" } }]);
    const asked = await screen.speak("tell it red");
    expect(asked.text).toBe("The agent on “Fix the login page” asked: “Red or blue?” Answer it with: “Red”. Yes or no?");
    expect(t3.writes).toEqual([]);
    expect((await screen.speak("yes")).text).toBe("Okay, I answered it.");
    expect(t3.writes).toEqual([{ tool: "t3_pending_request", args: { action: "respond", threadId: thread.threadId, requestId: "q1", answers: { color: "red-1" } } }]);
  });

  test("helpers of other agents, snoozed and settled threads stay out of it", async () => {
    const { t3, screen } = home;
    const quiet = [
      t3.add({ title: "helper", status: "running", relationshipToParent: "subagent" }),
      t3.add({ title: "later", status: "running", snoozed: true }),
      t3.add({ title: "over", status: "running", settled: true }),
    ];
    const thread = t3.add({ title: "Mine", status: "running" });
    await screen.next("agents", 0, ({ agents }) => agents.length === 1);
    const from = screen.messages.length;
    for (const each of [...quiet, thread]) each.status = "completed";
    expect((await screen.unasked(from)).text).toBe("Mine is finished.");
  });

  test("several at once are one piece of news, and one that was stopped is none", async () => {
    const { t3, screen } = home;
    const threads = ["One", "Two", "Three"].map((title) => t3.add({ title, status: "running" }));
    await screen.next("agents", 0, ({ agents }) => agents.length === 3);
    const from = screen.messages.length;
    ["completed", "failed", "interrupted"].forEach((status, at) => Object.assign(threads[at] ?? {}, { status }));
    expect((await screen.unasked(from)).text).toBe("One is finished. Two ran into trouble.");
  });

  test("a sign-in that ran out is said once, and nothing else breaks", async () => {
    const { t3, screen, claude } = home;
    t3.tokens.clear();
    expect((await screen.next("problem", 0)).message).toBe("T3 Code wants a new sign-in. Run bun run t3-login on the server.");
    await Bun.sleep(100);
    expect(screen.messages.filter((message) => message.type === "problem")).toHaveLength(1);
    claude.script = steps([{ tool: "list_agents" }], "I need to sign in again.");
    expect((await screen.type("how are my agents")).text).toBe("I need to sign in again.");
  });

  test("news waits for the end of a conversation", async () => {
    const { t3, screen, claude } = home;
    const thread = t3.add({ title: "Slow job", status: "running" });
    await screen.next("agents", 0, ({ agents }) => agents.length === 1);
    claude.script = () => ({ blocks: ["This is a long answer that takes its time to arrive, word by word."], tokenMs: 25 });
    screen.finishes = false;
    const from = screen.messages.length;
    screen.send({ type: "text", turn: "long", text: "talk to me" });
    await screen.until(() => claude.requests.length === 1);
    thread.status = "completed";
    await screen.next("say", from, (say) => say.turn === "long" && say.last);
    await Bun.sleep(150);
    expect(screen.messages.slice(from).some((message) => message.type === "say" && message.turn.startsWith("hub-"))).toBe(false);
    screen.finishes = true;
    screen.send({ type: "say.done", turn: "long" });
    expect((await screen.unasked(from)).text).toBe("Slow job is finished.");
  });

  test("starts one in a named project, only after a yes, with exactly the words he heard", async () => {
    const { t3, screen, claude } = home;
    claude.script = steps(["On it.", { tool: "start_agent", input: { project: "bennyecho", message: "Make the ears twitch when he hears his name." } }]);
    const asked = await screen.speak("get someone to make the ears twitch");
    expect(asked.text).toBe("On it. Start a new agent in bennyecho, and tell it: “Make the ears twitch when he hears his name.” Yes or no?");
    expect(asked.ask).toMatchObject({ question: "Start a new agent in bennyecho, and tell it: “Make the ears twitch when he hears his name.” Yes or no?" });
    expect(screen.latest("mood")?.mood).toBe("alert");
    expect(t3.writes).toEqual([]);
    const done = await screen.press(asked.ask as NonNullable<typeof asked.ask>, true);
    expect(done.text).toBe("Okay, it's on it.");
    expect(t3.writes).toEqual([
      {
        tool: "t3_thread_launch",
        args: { projectId: "p1", title: "Make the ears twitch when he hears his name.", message: "Make the ears twitch when he hears his name.", clientRequestId: `benny-${asked.ask?.ask}` },
      },
    ]);
    expect(screen.messages.some((message) => message.type === "ask.closed" && message.ask === asked.ask?.ask)).toBe(true);
    // Claude hears how it went with the next thing he says.
    let note = "";
    claude.script = (seen) => {
      note = seen.note;
      return "Good.";
    };
    await screen.type("thanks");
    expect(note).toContain("Josh said yes to starting an agent, and it was done.");
  });

  test("won't approve, and won't guess between two projects", async () => {
    const { t3, screen, claude } = home;
    const thread = t3.add({ title: "Deploy", status: "waiting", waitingForInput: true, approvals: 1 });
    t3.projects.push({ id: "p4", title: "music videos", workspaceRoot: "/w/v", archivedAt: null, deletedAt: null });
    const errors: string[] = [];
    let at = 0;
    const tries = [
      { tool: "reply_to_agent", input: { id: thread.threadId, message: "yes, approved" } },
      { tool: "start_agent", input: { project: "mus", message: "Do something." } },
      { tool: "start_agent", input: { project: "old", message: "Do something." } },
    ];
    claude.script = ({ results }) => {
      errors.push(...results.filter((result) => result.isError).map((result) => result.text));
      const next = tries[at++];
      return next === undefined ? "No luck." : [next];
    };
    const answer = await screen.type("approve the deploy");
    expect(answer.text).toBe("No luck.");
    expect(answer.ask).toBeNull();
    expect(errors[0]).toContain("Only Josh can give that, inside T3 Code");
    expect(errors[1]).toContain("More than one project has that name");
    expect(errors[2]).toContain("No project has that name");
    expect(t3.writes).toEqual([]);
  });
});

describe("when things break", () => {
  test("Claude down, busy, or refusing the key", async () => {
    const { claude, screen } = home;
    claude.script = () => ({ status: 401 });
    expect((await screen.type("hi")).text).toBe("My brain key isn't working. It needs a look on the server.");
    claude.script = () => ({ blocks: [], stop: "refusal" });
    expect((await screen.type("hi")).text).toBe("I can't help with that one.");
    claude.script = () => ({ blocks: ["Half", { tool: "list_timers" }], stop: "max_tokens" });
    expect((await screen.type("hi")).text).toBe("Half Sorry, I lost my train of thought there.");
    claude.script = () => "Back.";
    expect((await screen.type("hi")).text).toBe("Back.");
  });

  test("the voice service goes away in the middle, and comes back", async () => {
    const { claude, voice, screen } = home;
    claude.script = () => "Words.";
    voice.isDown = true;
    expect(await screen.type("hi")).toMatchObject({ text: "Words.", voiced: 0 });
    expect((await screen.speak("hi")).text).toBe("My ears aren't working right now.");
    expect(screen.latest("problem")?.message).toContain("voice service is down");
    voice.isDown = false;
    // Being heard again is proof enough that it is back.
    expect(await screen.speak("hi")).toMatchObject({ text: "Words.", voiced: 1 });
  });

  test("a broken, unknown or misused tool is told to Claude, and he goes on", async () => {
    const { claude, joshify, screen } = home;
    const seen: string[] = [];
    let at = 0;
    const tries = [{ tool: "launch_rocket" }, { tool: "set_timer", input: { minutes: "five" } }, { tool: "control_music", input: { action: "pause" } }, { tool: "set_lights", input: { target: "Moon", power: "on" } }];
    claude.script = ({ results }) => {
      seen.push(...results.map((result) => `${result.isError} ${result.text}`));
      const next = tries[at++];
      return next === undefined ? "I tried." : [next];
    };
    await joshify.host.stop();
    expect((await screen.type("do things")).text).toBe("I tried.");
    expect(seen).toHaveLength(4);
    expect(seen.every((text) => text.startsWith("true"))).toBe(true);
    expect(seen[2]).toContain("Joshify did not answer");
    expect(seen[3]).toContain("There are: Bedroom, Everywhere, Desk, Bed, Closet, Hall");
  });

  test("a service that restarted is reached again without a word", async () => {
    const { claude, joshify, screen } = home;
    claude.script = steps([{ tool: "now_playing" }], "Nothing is on.");
    joshify.host.restart();
    const failed = screen.messages.some((message) => message.type === "problem");
    expect((await screen.type("what's on")).text).toBe("Nothing is on.");
    expect(failed).toBe(false);
  });
});
