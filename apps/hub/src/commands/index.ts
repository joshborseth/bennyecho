import type { CatSound } from "@benny/protocol";
import { log } from "../log.ts";
import { readAnswer } from "../yesno.ts";
import { readAgents, runAgents } from "./agents.ts";
import { readChat, Rotation, runChat } from "./chat.ts";
import { type ClockCommand, readClock, runClock } from "./clock.ts";
import { type Answer, type Command, type Home, JOSHIFY, T3_CODE, THE_LIGHTS, trouble } from "./command.ts";
import { asLook, readLights, runLights, type LightsCommand } from "./lights.ts";
import { readMusic, runMusic } from "./music.ts";
import { readWeather, runWeather } from "./weather.ts";
import { bareWords, flatten, joined, LENGTH, listOf, NUMBER, withoutEnder, withoutOpener } from "./words.ts";

/**
 * What Benny understands without Claude. Everything in this folder is plain rules:
 * the same words always do the same thing, and what doesn't fit a rule does nothing.
 * Each topic has a file that reads words into a command, and runs one on the same
 * functions the touch panels use.
 */

// READING

/** Slips of the recogniser, and other ways to write the same. Tried only when the words as they came make no sense. */
const SLIPS: readonly (readonly [RegExp, string])[] = [
  [/\b(turn|switch|shut) of\b/g, "$1 off"],
  [/\b(turn|switch) (.+?) of\b(?= \||$)/g, "$1 $2 off"],
  [/\b(?:torn|turned|tern|turns)(?= (?:on|off|up|down|the)\b)/g, "turn"],
  [/\b(?:paws|pores|pours|paused|pose|pass)(?= (?:the|it|this)\b|$)/g, "pause"],
  [/\b(?:tim|dem|them|deem|din)(?= the\b)/g, "dim"],
  [/\bbright in\b/g, "brighten"],
  [/\b(?:time or|timber|time are|timor|tima|tire)\b/g, "timer"],
  [/\btimer (?:four|fore|of)(?= (?:\d|[a-z]+ (?:second|minute|hour)))/g, "timer for"],
  [/\bper cent\b/g, "percent"],
  [/\b(lights?|lamps?|kitchen|bedroom|room) read\b/g, "$1 red"],
  [/\b(lights?|lamps?|kitchen|bedroom|room) (?:blew|blow)\b/g, "$1 blue"],
  [/\b(the|all) (?:like|likes|light's|lice|lies|life|lite|lites|flights?|nights?)\b/g, "$1 lights"],
  [/\b(my|the) (?:ages|asians|agent's|adrians|aging|asian|agencies)\b/g, "$1 agents"],
  [/\b(needs?|anything|anyone) (?:mean|meet|knead) me\b/g, "$1 need me"],
  [/\b(?:meet|knead|neat|kneads|needs) me\b/g, "need me"],
  [/\bplaid\b|\bplate(?= (?:some|the)\b)|\bplays(?= (?:some|the)\b)/g, "play"],
  [/\bplay list\b/g, "playlist"],
  [/\bvolumes?\b/g, "volume"],
  [/\bget the (?=lights?\b)/g, "turn on the "],
];
/** These can't be anything else, so they are put right before any reading. */
const SURE_SLIPS: readonly (readonly [RegExp, string])[] = [
  [/\b((?:turn|switch|shut) (?:on|off)(?: all)?(?: the)?) (?:like|likes|lice|lite|lites)\b/g, "$1 lights"],
  [new RegExp(`\\b(${NUMBER}) (?:minuets?|mints|minuts)\\b`, "g"), "$1 minutes"],
];
const withoutSlips = (text: string): string => SLIPS.reduce((now, [slip, meant]) => now.replace(slip, meant), text);

const READERS = [readClock, readAgents, readWeather, readMusic, readLights, readChat];
const isChat = (command: Command): boolean => command.topic === "chat";
const isTitle = (command: Command): boolean => command.topic === "music" && command.do === "play" && "name" in command.what;

const read = (text: string): Command | null => {
  for (const reader of READERS) {
    const command = reader(text);
    if (command !== null) return command;
  }
  return null;
};

/** One command, with the politeness around it taken off a word at a time. */
const readOne = (text: string): Command | null => {
  for (let now = text; now !== ""; ) {
    // As it came first, for "play it again". A title waits until the politeness is off.
    const asIs = readMusic(joined(now));
    if (asIs !== null && !isTitle(asIs)) return asIs;
    const command = read(joined(withoutEnder(now, false)));
    if (command?.topic === "music" && command.do === "play" && "name" in command.what) {
      // "For me" and "now" may belong to the title, so both ways are kept.
      const whole = readMusic(joined(withoutEnder(now, true)));
      if (whole?.do === "play" && "name" in whole.what && whole.what.name !== command.what.name) return { ...whole, what: { ...whole.what, or: command.what.name } };
    }
    if (command !== null) return command;
    const next = withoutOpener(now);
    if (next === now) return null;
    now = next;
  }
  return null;
};

const BETWEEN = /(?: (?:and|then|also|plus)(?= )| \|)+ /g;

/** "It" in a later part of the sentence is what the part before was about. */
const linked = (command: Command, before: Command): Command => {
  const known = before.topic === "lights" && "where" in before ? before.where : null;
  if (known === null || command.topic !== "lights") return command;
  const lights: LightsCommand = command.do === "which" ? command.lights : command;
  return "where" in lights && "it" in lights.where ? { ...lights, where: known } : command;
};

const readSeveral = (text: string): Command[] | null => {
  const one = readOne(text);
  if (one !== null && !isTitle(one)) return [one];
  for (const gap of text.matchAll(BETWEEN)) {
    const [left, right] = [text.slice(0, gap.index), text.slice(gap.index + gap[0].length)];
    const first = readOne(left);
    if (first === null) continue;
    // "Off the music and the lights": the second part leans on the verb of the first.
    const verbs = bareStart(left).split(" ");
    const rest = readSeveral(right) ?? [verbs.slice(0, 2).join(" "), verbs[0]].map((verb) => readSeveral(`${verb} ${right}`)).find((commands) => commands !== null && !commands.some(isTitle)) ?? null;
    if (rest === null) continue;
    // "Play salt and pepper" is one title. Only what is clearly a command ends it.
    if (isTitle(first) && (right.split(" ").length < 3 || rest.some(isChat))) continue;
    const [second, ...others] = rest;
    return second === undefined ? [first] : [first, linked(second, first), ...others];
  }
  return one === null ? null : [one];
};

const bareStart = (text: string): string => {
  for (let now = text; ; ) {
    const next = withoutOpener(now);
    if (next === now || next === "") return joined(now);
    now = next;
  }
};

/** Everything in what he said, or null when any of it makes no sense. */
export const understand = (said: string): Command[] | null => {
  const text = SURE_SLIPS.reduce((now, [slip, meant]) => now.replace(slip, meant), flatten(said.slice(0, 400)));
  const commands = readSeveral(text) ?? readSeveral(withoutSlips(text));
  if (commands === null) return null;
  // A hello next to a real command needs no answer. A good night does.
  const real = commands.filter((command) => !isChat(command));
  const isGreeting = (command: Command) => command.do === "night" || command.do === "morning";
  return real.length === 0 ? [commands.find(isGreeting) ?? commands[0]].filter((command) => command !== undefined) : commands.filter((command) => !isChat(command) || isGreeting(command));
};

const LATER = `(?:(?:in|after|for) ${LENGTH}|(?:in|after|for) (?:a (?:while|bit|minute|few minutes))|at (?:${NUMBER}(?: ${NUMBER})?(?: (?:am|pm|a m|p m|oclock|thirty|fifteen))?|noon|midnight|sunset|sunrise|night)|tomorrow(?: \\w+)?|later|tonight|this evening|every (?:day|night|morning|evening)|(?:when|until|before|once|as soon as) .+)`;
const LAST = new RegExp(` ${LATER}$`);
const FIRST = new RegExp(`^${LATER}(?: \\|)? `);

/** "Turn off the lights at ten" is clear, but he has no way to do it. */
export const isForLater = (said: string): boolean => {
  const text = withoutSlips(flatten(said.slice(0, 400)));
  const start = bareStart(text);
  const now = [joined(text).replace(LAST, ""), start.replace(FIRST, "")].filter((each) => each !== joined(text) && each !== start);
  return now.some((each) => readSeveral(each)?.some((command) => command.topic === "music" || command.topic === "lights") === true);
};

// ANSWERING

export interface Reply {
  readonly say: readonly string[];
  readonly sound?: CatSound;
}

interface Question {
  readonly hear: NonNullable<Answer["hear"]>;
  readonly until: number;
}

/** One device's side of it: what he asked last, and which line comes next. */
export class Commands {
  private question: Question | null = null;
  private readonly rotation = new Rotation();

  constructor(
    private readonly home: Home,
    private readonly waits: { readonly answer: number; readonly answerPerLetter: number },
  ) {}

  /** Does what he said, and gives what to say about it. */
  async answer(said: string, signal?: AbortSignal): Promise<Reply> {
    const question = this.question !== null && Date.now() < this.question.until ? this.question : null;
    this.question = null;
    let commands = understand(said);
    if (question !== null && (commands === null || commands.every(isChat) || readAnswer(said) === "no")) {
      const text = flatten(said);
      const answer = question.hear(text);
      if (answer !== null) commands = [answer];
      else if (readAnswer(said) === "no" || /^(?:neither|none|nothing)\b/.test(bareWords(text))) return { say: ["Okay."] };
      // Short and unclear was meant as an answer.
      else if (commands === null && text.split(" ").length <= 3) return { say: ["I didn't get which one, so I left it."] };
    }
    if (commands === null) {
      log.info("command.unknown");
      return { say: [isForLater(said) ? "I can only do that right away, not later." : this.lost(said)] };
    }
    log.info("command.understood", { commands: commands.map((command) => `${command.topic}.${command.do}`).join(" ") });
    return this.run(commands, signal);
  }

  /** The time and timers alone, which need nothing but the hub. For when Claude should have answered and couldn't. */
  clock(said: string): string | null {
    const commands = understand(said) ?? [];
    const own = commands.filter((command): command is ClockCommand => command.topic === "clock");
    return own.length === 0 || own.length < commands.length ? null : own.map((command) => runClock(command, this.home).say).join(" ");
  }

  /** Different topics at the same time, one topic in the order he said it. */
  private async run(commands: readonly Command[], signal?: AbortSignal): Promise<Reply> {
    const topics = new Map<string, Promise<unknown>>();
    const answers = await Promise.all(
      commands.map((command) => {
        const answer = (topics.get(command.topic) ?? Promise.resolve()).then(() => this.runOne(command, signal));
        topics.set(command.topic, answer);
        return answer;
      }),
    );
    const asked = answers.filter((answer) => answer.hear !== undefined);
    const [first] = asked;
    // One question at a time, and it comes last, where he can answer it.
    const say = [...answers.filter((answer) => answer.hear === undefined), ...asked.slice(0, 1)].map((answer) => answer.say);
    if (first?.hear !== undefined) this.question = { hear: first.hear, until: Date.now() + this.waits.answer + first.say.length * this.waits.answerPerLetter };
    const sound = answers.find((answer) => answer.sound !== undefined)?.sound;
    return { say: [...new Set(say)].filter(Boolean), ...(sound === undefined ? {} : { sound }) };
  }

  private async runOne(command: Command, signal?: AbortSignal): Promise<Answer> {
    const { home } = this;
    const guard = (service: typeof JOSHIFY, answer: Promise<Answer>): Promise<Answer> => answer.catch((error: unknown) => ({ say: trouble(error, service) }));
    switch (command.topic) {
      case "clock":
        return runClock(command, home);
      case "lights":
        return guard(THE_LIGHTS, (async () => runLights(asLook(command, home), home))());
      case "music":
        return guard(JOSHIFY, runMusic(command, home, signal));
      case "agents":
        return guard(T3_CODE, runAgents(command, home, signal));
      case "weather":
        return runWeather(command, home);
      case "chat":
        return command.do === "help" ? { say: `I can ${listOf(this.abilities())}. Try ${this.example()}.` } : runChat(command, this.rotation);
    }
  }

  // NOT UNDERSTOOD

  private abilities(): string[] {
    const { music, lights, t3, weather } = this.home;
    return [
      ...(music.isSetUp ? ["play music"] : []),
      ...(lights.isSetUp ? ["do the lights"] : []),
      "keep timers",
      ...(t3.isSetUp ? ["check on your agents"] : []),
      ...(weather.isSetUp ? ["look at the weather"] : []),
      ...(music.isSetUp || lights.isSetUp ? [] : ["tell the time"]),
    ];
  }

  private example(): string {
    const { music, lights, t3 } = this.home;
    return this.rotation.next("example", [
      ...(music.isSetUp ? ["“play some jazz”"] : []),
      ...(lights.isSetUp ? ["“dim the lights”"] : []),
      "“set a pasta timer for ten minutes”",
      ...(t3.isSetUp ? ["“does anything need me?”"] : []),
    ]);
  }

  /** He says so, and what he can do instead. A word about one topic gets help with that one. */
  private lost(said: string): string {
    const { music, lights, t3 } = this.home;
    const text = flatten(said);
    const sorry = this.rotation.next("sorry", ["That one went past my ears.", "Hm. I didn't get that.", "I'm a cat. That was too much at once.", "No idea what that was."]);
    if (/\b(?:timers?|alarms?|remind)\b/.test(text)) return `${sorry} For a timer, say something like “set a tea timer for four minutes”.`;
    if (lights.isSetUp && /\b(?:lights?|lamps?|brightness)\b/.test(text)) return `${sorry} For the lights, say something like “turn off the lights” or “lights to 40 percent”.`;
    if (music.isSetUp && /\b(?:music|songs?|play|playlist|album|volume)\b/.test(text)) return `${sorry} For music, say “play” and a name, or “pause” or “next”.`;
    if (t3.isSetUp && /\bagents?\b/.test(text)) return `${sorry} About your agents, ask “what are my agents doing?”`;
    const can = listOf(this.abilities());
    return `${sorry} ${this.rotation.next("can", [`I can ${can}.`, `What I can do: ${can}.`, `Try ${this.example()}.`])}`;
  }
}
