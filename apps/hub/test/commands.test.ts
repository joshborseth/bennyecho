import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { isForLater, understand } from "../src/commands/index.ts";
import { CATALOG } from "./fakes/joshify.ts";
import { furnished, type Home } from "./home.ts";

let home: Home | null = null;
afterEach(async () => {
  await home?.stop();
  home = null;
});

/** A command in one short line: "lights.set kitchen,bedroom power=off". */
const short = (said: string): string => {
  const commands = understand(said);
  if (commands === null) return isForLater(said) ? "later" : "-";
  return commands
    .map((command) => {
      const parts = Object.entries(command as Record<string, unknown>).flatMap(([key, value]): string[] => {
        if (["topic", "do"].includes(key) || value === null || value === false) return [];
        if (key === "where") {
          const where = value as { all?: true; but?: string[]; names?: string[]; it?: true; here?: true };
          return [where.all ? ["all", ...(where.but ?? []).map((name) => `-${name}`)].join(" ") : where.it ? "it" : where.here ? "here" : (where.names ?? []).join(",")];
        }
        if (key === "what") {
          const what = value as { kind: string; name?: string; or?: string };
          return [what.name === undefined ? what.kind : `${what.kind}:${what.name}${what.or === undefined ? "" : `|${what.or}`}`];
        }
        if (key === "which") return [Object.values(value as object).join("")];
        if (typeof value === "object") return [];
        return [`${key}=${String(value)}`];
      });
      return [`${command.topic}.${command.do}`, ...parts].join(" ");
    })
    .join(" + ");
};

describe("reading", () => {
  const cases: Record<string, [string, string][]> = {
    music: [
      ["Hey Benny, play Harvest Moon by Neil Young", "music.play any:harvest moon by neil young"],
      ["can you play Wish You Were Here", "music.play any:wish you were here"],
      ["Benny play some jazz please", "music.play mood:jazz"],
      ["put some jazz on", "music.play mood:jazz"],
      ["can we have some music", "music.play anything"],
      ["play Rumours by Fleetwood Mac on the TV", "music.play any:rumours by fleetwood mac on=tv"],
      ["play Radiohead on shuffle on the TV", "music.play any:radiohead shuffle=true on=tv"],
      ["play Me and Bobby McGee for me", "music.play any:me and bobby mcgee for me|me and bobby mcgee"],
      ["play an album by Queen", "music.play artist:queen"],
      ["play my favorites", "music.play liked"],
      ["play music here", "music.move to=echo plays=true"],
      ["switch to the TV", "music.move to=tv"],
      // Titles that look like something else.
      ["play Hello, Goodbye", "music.play any:hello goodbye"],
      ["play Salt and Pepper", "music.play any:salt and pepper"],
      ["play Turn Off the Light", "music.play any:turn off the light"],
      ["play Thank You", "music.play any:thank you"],
      ["play Stop", "music.play any:stop"],
      ["play Next to Me", "music.play any:next to me"],
      ["play it again", "music.restart"],
      ["please pause", "music.control action=pause"],
      ["i don't like this song", "music.control action=next"],
      ["play a different song", "music.control action=next"],
      ["go back a song", "music.control action=previous"],
      ["what am I listening to", "music.now"],
      ["make it a lot louder", "music.volume by=25"],
      ["can you turn it down a little", "music.volume by=-5"],
      ["turn the volume to max", "music.volume to=100"],
      ["shut up", "music.stop"],
      ["play jazz for an hour", "music.not-later"],
    ],
    lights: [
      ["could you please turn off the lights", "lights.set all power=off"],
      ["Okay, so, um, could you turn the lights down a tiny bit please?", "lights.step all by=-10"],
      ["I'd like you to dim the kitchen", "lights.step kitchen by=-20"],
      ["did I leave the kitchen light on", "lights.status kitchen light"],
      ["turn on the kitchen lights to 30 percent", "lights.set kitchen lights brightness=30"],
      ["set the brightness to 70 percent", "lights.set all brightness=70"],
      ["turn the kitchen down to ten percent", "lights.set kitchen brightness=10"],
      ["kitchen all the way up", "lights.set kitchen brightness=100"],
      ["raise the kitchen by ten", "lights.step kitchen by=10"],
      ["set the kitchen and the bedroom to 40 percent", "lights.set kitchen,bedroom brightness=40"],
      ["make the lights blue at 30 percent", "lights.set all color=blue brightness=30"],
      ["blue lights in the bedroom", "lights.set bedroom color=blue"],
      ["make it warmer", "lights.set it color=warm white"],
      ["turn everything off but the desk", "lights.set all -desk power=off"],
      ["turn off the lights in here", "lights.set here power=off"],
      ["the bedroom is too bright", "lights.step bedroom by=-20"],
      ["sunset mode in the bedroom", "lights.set bedroom look=sunset"],
      ["turn it off", "lights.which"],
      ["set it to 30 percent", "lights.which"],
      ["turn off the lights at ten", "later"],
      ["in ten minutes turn off the lights", "later"],
      ["turn on the lights when I get home", "later"],
    ],
    timers: [
      ["set a timer for an hour and a half", "clock.start seconds=5400"],
      ["set a timer for 1 hour and 20 minutes", "clock.start seconds=4800"],
      ["set a timer for two and a half minutes called tea", "clock.start seconds=150 label=tea"],
      ["Timer for twenty-five minutes for the pasta", "clock.start seconds=1500 label=pasta"],
      ["start a pasta timer for half an hour", "clock.start seconds=1800 label=pasta"],
      ["set a second timer for 3 minutes", "clock.start seconds=180"],
      ["90 second timer", "clock.start seconds=90"],
      ["wake me in 45 minutes", "clock.start seconds=2700"],
      ["timer for 5", "clock.start seconds=300"],
      ["set a timer", "clock.start"],
      ["set a timer for a few minutes", "clock.start"],
      ["one more minute", "clock.add seconds=60"],
      ["give me five more minutes", "clock.add seconds=300"],
      ["how long do I have left on the tea timer", "clock.left tea"],
      ["how are my timers", "clock.left"],
      ["cancel all timers", "clock.cancel all=true"],
      ["cancel", "clock.cancel-what"],
      ["set a tea timer for four minutes and a pasta timer for ten minutes", "clock.start seconds=240 label=tea + clock.start seconds=600 label=pasta"],
    ],
    agents: [
      ["do any agents need me", "agents.needs"],
      ["is anyone waiting for me", "agents.needs"],
      ["does anything meet me", "agents.needs"],
      ["any news from my agents", "agents.status"],
      ["what's the agent on login doing", "agents.one name=login"],
      ["start an agent to fix the login page", "agents.only-reading"],
      ["tell the agent to go on", "agents.only-reading"],
      ["stop the login agent", "agents.only-reading"],
    ],
    several: [
      ["pause the music, turn off the lights and set a timer for ten minutes", "music.control action=pause + lights.set all power=off + clock.start seconds=600"],
      ["play Thunder and turn off the lights", "music.play any:thunder + lights.set all power=off"],
      ["turn off the lights and the music", "lights.set all power=off + music.control action=pause"],
      ["turn the kitchen to red and the bedroom to green", "lights.set kitchen color=red + lights.set bedroom color=green"],
      ["turn on the bedroom and make it blue", "lights.set bedroom power=on + lights.set bedroom color=blue"],
      ["next song and turn it up", "music.control action=next + music.volume by=10"],
      ["thanks, turn off the lights", "lights.set all power=off"],
      ["good night, turn off the lights", "chat.night + lights.set all power=off"],
      // Half understood is not understood.
      ["turn off the lights and order me a pizza", "-"],
    ],
    slips: [
      ["hey penny turn on the lights", "lights.set all power=on"],
      ["timer four five minutes", "clock.start seconds=300"],
      ["lights read", "lights.set all color=red"],
      ["turn on the like", "lights.set all power=on"],
      ["set a timer for five minuets", "clock.start seconds=300"],
    ],
    "nothing in it": [
      ["don't turn off the lights", "-"],
      ["do not turn off the music", "-"],
      ["don't play that", "-"],
      ["what's the capital of France", "-"],
      ["what time is it in Tokyo", "-"],
      ["how do timers work", "-"],
      ["I was talking to my mom about the lights yesterday", "-"],
      ["the lights in the car are on again", "-"],
      ["call mom", "-"],
      ["the kitchen", "-"],
      ["the", "-"],
    ],
  };
  for (const [about, sentences] of Object.entries(cases)) {
    test(`${about}: ${sentences.length} sentences`, () => {
      expect(sentences.map(([said]) => [said, short(said)])).toEqual(sentences);
    });
  }
});

/** Music in the queue, two timers and an agent with a question: every example has something to work on. */
const lived = async (): Promise<Home> => {
  const made = await furnished({
    before: ({ joshify, t3 }) => {
      Object.assign(joshify, { song: CATALOG.songs[3], upNext: CATALOG.songs.slice(4, 6), playing: true });
      t3.add({ title: "Fix login", waitingForInput: true, questions: [{ requestId: "q", questions: [{ id: "a", header: "h", question: "Which color?", options: [] }] }] });
      t3.add({ title: "Write the docs", status: "running" });
    },
  });
  await made.screen.type("turn on the lights and set a pasta timer for ten minutes");
  return made;
};

describe("every example in the README", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const section = readme.slice(readme.indexOf("## What he understands"), readme.indexOf("What he does when it isn't clear"));
  const rows = [...section.matchAll(/^\| ([A-Z][^|]+) \| (“.+) \|$/gm)].map(([, about = "", examples = ""]) => ({ about, examples: [...examples.matchAll(/“([^”]+)”/g)].map(([, said = ""]) => said) }));
  const topics: Record<string, string[]> = {
    Playing: ["music"], Music: ["music"], Lights: ["lights"], Timers: ["clock"], Agents: ["agents"], Weather: ["weather"], "Small talk": ["chat"],
    "Two at once": ["music", "lights", "chat"], "Slips of the ear": ["music", "lights", "clock", "agents"],
  };
  /** What he says when he didn't do it, or asks back. */
  const failed = /I don't know a|couldn't find|isn't answering|aren't answering|isn't set up|turned that down|can't|Do you mean|Which one|What should|or the|went past|didn't get|too much at once|No idea|No timer|There's no|isn't paused|isn't running|off right now|right away|Something went wrong/;

  test("is found by this test", () => {
    expect(rows.map((row) => row.about)).toEqual(Object.keys(topics));
    expect(rows.flatMap((row) => row.examples).length).toBeGreaterThan(80);
  });

  for (const { about, examples } of rows) {
    test(`${about}: ${examples.length} examples, read and done`, async () => {
      expect(examples.filter((said) => !understand(said)?.every((command) => topics[about]?.includes(command.topic)))).toEqual([]);
      if (about === "Two at once") expect(examples.filter((said) => understand(said)?.length !== 2)).toEqual([]);
      home = await lived();
      const wrong: string[] = [];
      for (const said of examples) {
        // Each one finds the same home, whatever the one before did to it.
        Object.assign(home.joshify, { song: CATALOG.songs[3], upNext: CATALOG.songs.slice(4, 6), playing: true, volume: 0.2 });
        const { timers = [] } = home.screen.latest("timers") ?? {};
        if (/dim|tim |brighten|dark/.test(said)) await home.screen.type("turn on the lights and dim the lights");
        if (said.startsWith("set a pasta")) for (const { id } of timers) await home.screen.tap({ what: "timer.cancel", timer: id });
        else if (!timers.some((timer) => timer.label === "pasta")) await home.screen.type("set a pasta timer for ten minutes");
        if (said.startsWith("resume the pasta")) await home.screen.type("pause the pasta timer");
        const extra = home.screen.latest("timers")?.timers.filter((timer) => timer.label !== "pasta" && !said.startsWith("set a pasta")) ?? [];
        for (const { id } of extra) await home.screen.tap({ what: "timer.cancel", timer: id });
        const { text, sounds, voiced } = await home.screen.type(said);
        if (failed.test(text) || (text === "" && sounds.length === 0) || (text !== "" && voiced === 0)) wrong.push(`${said} -> ${text}`);
        if (process.env["SHOW_ANSWERS"] !== undefined) console.log(`${said.padEnd(52)} ${text} ${sounds.length > 0 ? `(${sounds.join()})` : ""}`);
      }
      expect(wrong).toEqual([]);
      expect(home.screen.complaints).toEqual([]);
      expect(home.t3.writes).toEqual([]);
      expect(home.screen.messages.filter((message) => message.type === "problem" || message.type === "ask")).toEqual([]);
    }, 20_000);
  }
});

describe("answers", () => {
  const sent = (home: Home) => home.lights.frames.map(({ topic, payload }) => `${topic} ${JSON.stringify(payload)}`);
  const played = (home: Home) => home.joshify.calls.filter((call) => call.tool === "play_on_tv").map((call) => call.args);

  test("several lights fit: one short question, and the answer counts", async () => {
    home = await furnished();
    const { screen } = home;
    expect((await screen.type("turn on the shelf")).text).toBe("Living Room Shelf on.");
    expect((await screen.type("turn on the kitchn")).text).toBe("Kitchen on.");
    home.lights.frames.length = 0;
    expect((await screen.type("turn on the left")).text).toBe("Bedroom Left on.");
    home.lights.frames.length = 0;
    expect((await screen.type("turn off the lights in here")).text).toBe("Which one: Bedroom, Living Room or Kitchen?");
    expect(sent(home)).toEqual([]);
    expect((await screen.type("the kitchen")).text).toBe("Kitchen off.");
    expect(sent(home).at(0)).toBe('Kitchen/set {"state":"OFF"}');
  });

  test("a new command goes before an open question, and never mind drops it", async () => {
    home = await furnished({ before: ({ joshify }) => Object.assign(joshify, { song: CATALOG.songs[3], playing: true }) });
    const { screen } = home;
    expect((await screen.type("turn it off")).text).toBe("The lights or the music?");
    expect((await screen.type("what time is it")).text).toStartWith("It's ");
    expect((await screen.type("the music")).text).not.toBe("Paused.");
    await screen.type("turn it off");
    expect((await screen.type("never mind")).text).toBe("Okay.");
    await screen.type("turn it off");
    expect((await screen.type("banana")).text).toBe("I didn't get which one, so I left it.");
    expect(home.joshify.playing).toBe(true);
    await screen.type("turn it off");
    expect((await screen.type("the music")).text).toBe("Paused.");
    expect(home.joshify.playing).toBe(false);
  });

  test("a question waits only so long", async () => {
    home = await furnished({ waits: { answer: 60 } });
    await home.screen.type("turn it off");
    await Bun.sleep(80);
    await home.screen.type("the lights");
    expect(home.lights.frames).toEqual([]);
  });

  test("finds music the way he means it, and asks when it can't know", async () => {
    home = await furnished();
    const { screen, joshify } = home;
    const say = async (said: string) => (await screen.type(said)).text;
    // The first of two songs with that title is the one Joshify puts first, unless he says by whom.
    expect(await say("play Harvest Moon")).toBe("Playing Harvest Moon by Neil Young.");
    expect(await say("play Harvest Moon by Poolside")).toBe("Playing Harvest Moon by Poolside.");
    expect(played(home).at(-1)).toEqual({ songIds: ["harvest-2"] });
    expect(await say("play harvest moon poolside")).toBe("Playing Harvest Moon by Poolside.");
    expect(await say("play Stand By Me")).toBe("Playing Stand by Me by Ben E. King.");
    expect(await say("play Salt and Pepper")).toBe("Playing Salt and Pepper by Somebody Else.");
    expect(await say("play Rumours by Fleetwood Mac")).toBe("Playing the album Rumours by Fleetwood Mac.");
    expect(await say("play Karma Polise")).toBe("Playing Karma Police by Radiohead.");
    expect(await say("play cooking")).toBe("Playing your playlist Cooking.");
    const before = played(home).length;
    expect(await say("play America")).toBe("The artist America, or the song by Simon & Garfunkel?");
    expect(await say("the song")).toBe("Playing America by Simon & Garfunkel.");
    expect(await say("play that creep thing")).toBe("Do you mean Creep by Radiohead?");
    expect(played(home)).toHaveLength(before + 1);
    expect(await say("yes")).toBe("Playing Creep by Radiohead.");
    expect(await say("play that creep thing")).toBe("Do you mean Creep by Radiohead?");
    expect(await say("no")).toBe("Okay.");
    expect(played(home)).toHaveLength(before + 2);
    joshify.song = null;
    expect(await say("play some music")).toBe("What should I play?");
    expect(await say("Radiohead please")).toBe("Playing Radiohead.");
    expect(await say("shuffle Radiohead")).toBe("Playing Radiohead.");
    expect(played(home).at(-1)).toEqual({ songIds: ["creep-01", "karma-01"], shuffle: true });
  });

  test("the same words always do the same", async () => {
    home = await furnished();
    for (const said of ["play Radiohead", "play Harvest Moon", "play some jazz"]) {
      await home.screen.type(said);
      const first = played(home).at(-1);
      await home.screen.type("turn off the lights");
      await home.screen.type(said);
      expect(played(home).at(-1)).toEqual(first as Record<string, unknown>);
    }
  });

  test("the TV asleep, or not starting", async () => {
    home = await furnished();
    home.joshify.outcome = "TvAsleep";
    expect((await home.screen.type("play Creep")).text).toBe("The TV is asleep. Press power on its remote, and the music starts there.");
    home.joshify.outcome = "Failed";
    expect((await home.screen.type("play Creep")).text).toBe("I tried, but the TV didn't start playing.");
  });

  test("with nothing playing", async () => {
    home = await furnished();
    const say = async (said: string) => (await home?.screen.type(said))?.text;
    expect(await say("pause")).toBe("Nothing is playing.");
    expect(await say("what's playing")).toBe("Nothing is playing.");
    expect(await say("next")).toBe("Nothing is playing.");
    expect(await say("stop")).toBe("Okay.");
  });

  test("brightness: only lit ones, as far as it goes, and honest about dead bulbs", async () => {
    home = await furnished();
    const { screen, lights } = home;
    const say = async (said: string) => (await screen.type(said)).text;
    await say("bedroom on");
    lights.frames.length = 0;
    expect(await say("dim the lights")).toBe("Lights at 80 percent.");
    // The rooms that were dark stay dark. The closet belongs to the bedroom.
    expect([...lights.on].sort()).toEqual(["Bedroom Left", "Bedroom Right", "Closet"]);
    expect(await say("make them brighter")).toBe("Lights at 100 percent.");
    expect(await say("brighter")).toBe("That's as bright as it gets.");
    expect(await say("lights to 150 percent")).toBe("A hundred percent is as bright as it gets.");
    expect(await say("lights to zero percent")).toBe("Lights off.");
    expect(await say("dim the kitchen")).toBe("Kitchen is off right now.");
    lights.dead.add("Kitchen Sink");
    expect(await say("kitchen on")).toBe("Kitchen on. 1 of 2 lights followed.");
    expect(await say("turn on the sink")).toBe("Kitchen Sink isn't answering.");
    expect(await say("make the closet blue")).toBe("Closet can't show colors.");
    expect(await say("turn on the attic")).toBe("I don't know a light called attic. There's Bedroom, Living Room and Kitchen.");
    expect(await say("turn off the TV")).toBe("I can put music on the TV, but I can't switch it on or off.");
  });

  test("timers by name, by length, and two of a name", async () => {
    home = await furnished();
    const { screen } = home;
    const say = async (said: string) => (await screen.type(said)).text;
    await say("set a pasta timer for ten minutes and a tea timer for four minutes");
    expect(await say("how long is left")).toMatch(/^The tea timer has (?:4 minutes|3 minutes and 59 seconds) left and the pasta timer has /);
    expect(await say("add a minute")).toBe("Which one: the tea timer or the pasta timer?");
    expect(await say("the pasta one")).toMatch(/^1 minute more\. (?:11 minutes|10 minutes and 59 seconds) left on pasta\.$/);
    expect(await say("set a pasta timer for two minutes")).toBe("Pasta 2 timer set for 2 minutes.");
    expect(await say("cancel the pasta two timer")).toBe("Pasta 2 timer stopped.");
    expect(await say("cancel the egg timer")).toBe("There's no egg timer. I have the tea timer and the pasta timer.");
    expect(await say("set a timer")).toBe("For how long?");
    expect(await say("five")).toBe("Timer set for 5 minutes.");
    expect(await say("cancel the five minute timer")).toBe("5 minute timer stopped.");
    expect(await say("stop all timers")).toBe("All timers stopped.");
  });

  test("a reminder says what it was for", async () => {
    home = await furnished();
    const from = home.screen.messages.length;
    await home.screen.type("remind me in one second to take out the trash");
    expect((await home.screen.unasked(from)).text).toBe("Josh, your timer is done: take out the trash.");
  });

  test("agents: reading only", async () => {
    home = await furnished();
    const { screen, t3 } = home;
    const say = async (said: string) => (await screen.type(said)).text;
    expect(await say("what are my agents doing")).toBe("None of your agents is doing anything right now.");
    expect(await say("does anything need me")).toBe("No, nothing needs you.");
    t3.add({ title: "Deploy", status: "waiting", waitingForInput: true, approvals: 1 });
    expect(await say("does anything need me")).toBe("Yes. Deploy waits for your approval in T3 Code.");
    expect(await say("tell the deploy agent to go on")).toBe("I can only tell you how your agents are doing. You can answer or stop one on the screen.");
    expect(t3.writes).toEqual([]);
  });

  test("what he doesn't understand: he says so, says what he can do, and varies it", async () => {
    home = await furnished();
    const said = new Set<string>();
    for (let i = 0; i < 6; i++) said.add((await home.screen.type("what's the capital of France")).text);
    expect(said.size).toBeGreaterThan(4);
    for (const text of said) {
      expect(text).not.toMatch(/brain|key|claude|error/i);
      expect(text).toMatch(/timer|music|jazz|lights/);
    }
    expect((await home.screen.type("do something nice with the lights")).text).toContain("For the lights, say something like");
    expect(home.screen.messages.filter((message) => message.type === "problem")).toEqual([]);
    expect(home.claude.requests).toEqual([]);
  });

  test("nothing set up: one plain sentence for each", async () => {
    home = await furnished({ config: { music: null, lightsUrl: null, agents: null, weather: null } });
    const { screen } = home;
    const say = async (said: string) => (await screen.type(said)).text;
    expect(await say("play Creep")).toBe("Music isn't set up yet.");
    expect(await say("turn on the lights")).toBe("The lights aren't set up yet.");
    expect(await say("what are my agents doing")).toBe("T3 Code isn't set up yet.");
    expect(await say("what's the weather")).toBe("I don't know where home is yet, so I can't look up the weather.");
    // One that is there still does its part.
    expect(await say("turn off the lights and set a timer for five minutes")).toBe("The lights aren't set up yet. Timer set for 5 minutes.");
    expect(await say("what can you do")).toBe("I can keep timers and tell the time. Try “set a pasta timer for ten minutes”.");
  });

  test("services that are down: one plain sentence for each", async () => {
    home = await furnished();
    const { screen, joshify, t3, lights, weather } = home;
    await Promise.all([joshify.host.stop(), t3.host.stop()]);
    lights.stop();
    weather.isDown = true;
    await Bun.sleep(30);
    const say = async (said: string) => (await screen.type(said)).text;
    expect(await say("play Creep")).toBe("Joshify isn't answering right now.");
    expect(await say("pause the music and turn off the lights")).toBe("Joshify isn't answering right now. The lights aren't answering right now.");
    expect(await say("does anything need me")).toBe("T3 Code isn't answering right now.");
    expect(await say("is it going to rain")).toBe("The weather service isn't answering right now.");
  });

  test("a slow service gets a hang on, and both halves run at once", async () => {
    home = await furnished({ waits: { slowTool: 30 } });
    home.joshify.playMs = 90;
    const answer = await home.screen.type("play Creep and turn on the lights");
    expect(answer.sentences).toEqual(["Hang on.", "Playing Creep by Radiohead.", "Lights on."]);
    const lit = home.lights.frames[0]?.at ?? Number.POSITIVE_INFINITY;
    expect(lit).toBeLessThan(Date.now() - 50);
  });

  test("spoken words go the same way, and a mumble does nothing", async () => {
    home = await furnished();
    expect((await home.screen.speak("Hey Benny, turn on the kitchen.")).text).toBe("Kitchen on.");
    home.lights.frames.length = 0;
    expect((await home.screen.speak("turn off the lights", { confidence: 0.1 })).text).toBe("Sorry, I didn't catch that.");
    expect(home.lights.frames).toEqual([]);
  });
});
