import type { Timer } from "@benny/protocol";
import { formatLocal } from "../localtime.ts";
import { MAX_TIMER_SECONDS } from "../timers.ts";
import { readAnswer } from "../yesno.ts";
import type { Answer, Home } from "./command.ts";
import { bareWords, capital, closest, LENGTH, listOf, NUMBER, numberOf, secondsIn, spokenLength } from "./words.ts";

/** Which timer: by its name, by the length it was set for, or null when neither was said. The id is only for an answer to "which one?". */
type Which = { readonly label: string } | { readonly seconds: number } | { readonly id: string } | null;

export type ClockCommand = { readonly topic: "clock" } & (
  | { readonly do: "start"; readonly seconds: number | null; readonly label: string | null }
  | { readonly do: "cancel"; readonly which: Which; readonly all: boolean }
  /** "Cancel", and nothing more. */
  | { readonly do: "cancel-what" }
  | { readonly do: "pause" | "resume"; readonly which: Which; readonly all: boolean }
  | { readonly do: "left"; readonly which: Which }
  | { readonly do: "add"; readonly seconds: number; readonly which: Which }
  | { readonly do: "time" }
  | { readonly do: "date" }
);

const TIMER = "(?:timers?|alarms?|countdowns?)";
const START = "(?:set|start|make|create|give me|put on|put|begin|add|run|get me|get|i need|need)(?: up| me)?";
const ARTICLE = "(?:(?:a|an|the|my|another|one|new) )*";
const LABEL = "([a-z0-9]+(?: [a-z0-9]+){0,4}?)";
const TASK = "([a-z0-9]+(?: [a-z0-9]+){0,7})";
/** Lengths are replaced by "@" before these are tried. */
const NAMED_BEFORE = new RegExp(`^(?:${START} )?${ARTICLE}(?:@ )?(?:${LABEL} )?${TIMER}(?: (?:for|of|to|at|lasting))?(?: @)?$`);
const NAMED_AFTER = new RegExp(`^(?:${START} )?${ARTICLE}(?:@ )?${TIMER}(?: (?:for|of) @)? (?:for|called|named|labell?ed)(?: the| my| an?)? ${LABEL}(?: (?:for|of) @)?$`);
const REMINDER = new RegExp(`^(?:remind|wake|buzz|ping|call|alert) me(?: up)? (?:in|after) @(?: (?:to|about|for)(?: the| my)? ${TASK})?$`);
const REMINDER_LAST = new RegExp(`^remind me (?:to|about)(?: the| my)? ${TASK} (?:in|after) @$`);
/** What a name can't be: a length that wasn't understood, or another part of the sentence. */
const NO_LABEL =
  /\b(?:seconds?|minutes?|hours?|few|couple|some|while|bit|long|short|timers?|alarms?|and|for|to|in|at|am|pm|noon|midnight|the|my|how|hows|do|does|did|dont|what|whats|which|why|is|are|any|there|check|show|list|i|you|it|that|this|\d+)\b|@/;

const isNumber = (text: string): boolean => new RegExp(`^${NUMBER}$`).test(text);

const CANCEL = "(?:cancel|stop|clear|turn off|shut off|switch off|delete|remove|end|kill|dismiss|get rid of)";
const DETERMINER = "(?:(?:the|my|that|this|all|both|every|of|those|these) )*";

const timerOf = (label: string | undefined, seconds: number): Which =>
  label !== undefined && !/^(?:it|that|this|the|my)$/.test(label) ? { label } : seconds > 0 ? { seconds } : null;

const MORE = new RegExp(`\\b(an?|${NUMBER}) more ((?:second|minute|hour)s?)\\b`, "g");
const A_LENGTH = new RegExp(LENGTH);

const readStart = (text: string, seconds: number): ClockCommand | null => {
  const start = (label: string | null, length = seconds): ClockCommand => ({ topic: "clock", do: "start", seconds: length > 0 ? length : null, label });
  const reminder = REMINDER.exec(text) ?? REMINDER_LAST.exec(text);
  if (reminder !== null) return seconds > 0 ? start(reminder[1] ?? null) : null;
  const isAsked = new RegExp(`^${START} `).test(text);
  // "Pasta timer" alone doesn't say what to do with it.
  if ((!isAsked && seconds === 0 && !new RegExp(`^${TIMER} for ${NUMBER}$`).test(text)) || new RegExp(`^${CANCEL} `).test(text)) return null;
  const before = NAMED_BEFORE.exec(text);
  if (before !== null && (before[1] === undefined || !(NO_LABEL.test(before[1]) || isNumber(before[1])))) return start(before[1] ?? null);
  const after = NAMED_AFTER.exec(text)?.[1];
  if (after === undefined) return null;
  // A number alone is minutes, as on any kitchen timer.
  if (seconds === 0 && isNumber(after)) return start(null, (numberOf(after) ?? 0) * 60);
  if (!NO_LABEL.test(after)) return start(after);
  return seconds === 0 && /\b(?:few|couple|some|while|bit)\b/.test(after) ? start(null) : null;
};

export const readClock = (said: string): ClockCommand | null => {
  const topic = "clock";
  if (/^(?:(?:whats|what is|tell me|do you know|do you have|have you got|got|give me|check) )?(?:the )?(?:current )?time(?: is it)?(?: right)?(?: now)?$|^what time is it(?: right)?(?: now)?$/.test(said)) return { topic, do: "time" };
  if (/^(?:(?:whats|what is|tell me|check) )?(?:the |todays )?(?:current )?date(?: today)?$|^what (?:day|date) is (?:it|today)(?: today)?$|^whats? (?:is )?(?:the day|today)(?: today)?$/.test(said)) return { topic, do: "date" };
  if (/^cancel(?: it| that)?$/.test(said)) return { topic, do: "cancel-what" };

  if (/^(?:the |my )?(?:timers|alarms)$/.test(said)) return { topic, do: "left", which: null };

  // "One more minute" and "another minute" are a length with something in the middle.
  const spoken = said.replace(/\ba second (?=(?:[a-z]+ )?timer\b)/, "another ").replace(/\banother (?=(?:second|minute|hour)\b)/g, "another one ").replace(MORE, "$1 $2 more");
  const seconds = secondsIn(spoken);
  const text = spoken.replace(A_LENGTH, "@");
  const start = readStart(text, seconds);
  if (start !== null) return start;

  const hold = new RegExp(`^(?:(?<p>pause|hold|freeze)|resume|unpause|un pause|continue|restart|start) (?<det>${DETERMINER})(?:@ )?(?:${LABEL} )?(?<noun>${TIMER})(?: again)?$`).exec(text);
  if (hold !== null) {
    const { p, det = "", noun = "" } = hold.groups ?? {};
    const label = hold[3];
    if (label === undefined || !NO_LABEL.test(label)) {
      const one = timerOf(label, seconds);
      return { topic, do: p === undefined ? "resume" : "pause", which: one, all: one === null && (/\b(?:all|both|every)\b/.test(det) || noun.endsWith("s")) };
    }
  }

  const cancel =
    new RegExp(`^${CANCEL} (?<det>${DETERMINER})(?:@ )?(?:${LABEL} )?(?<noun>${TIMER})(?: (?:for|called|named|on)(?: the| my)? (?:@|${LABEL}))?$`).exec(text) ??
    new RegExp(`^(?:turn|switch|shut) (?<det>${DETERMINER})(?:@ )?(?:${LABEL} )?(?<noun>${TIMER}) off()$`).exec(text);
  if (cancel !== null) {
    const { det = "", noun = "" } = cancel.groups ?? {};
    const label = cancel[2] || cancel[4] || undefined;
    if (label === undefined || !NO_LABEL.test(label)) {
      const one = timerOf(label, seconds);
      return { topic, do: "cancel", which: one, all: one === null && (/\b(?:all|both|every)\b/.test(det) || noun.endsWith("s")) };
    }
  }

  const ON = `(?: (?:on|in|for|of|until|till|to|before)(?: (?:the|my|that))?(?: @)?(?: ${LABEL})??(?: ${TIMER})?(?: is(?: done| up| ready| over)?| goes off| ends?| rings?)?)?`;
  const left =
    new RegExp(`^(?:how (?:long|much)(?: more)?(?: time)?|how many (?:minutes|seconds|hours)|(?:whats |what is )?(?:the )?time)(?: is| are| do i have)?(?: there)?(?: still)? ?(?:left|longer|remaining|to go)?${ON}$`).exec(text) ??
    new RegExp(`^(?:whats|what is) left(?: on)(?: the| my)?(?: @)?(?: ${LABEL})??(?: ${TIMER})?$`).exec(text) ??
    new RegExp(`^(?:hows|how is|how are|check(?: on)?|whats|show(?: me)?|list|what about)(?: all)? (?:the |my )(?:@ )?(?:${LABEL} )?${TIMER}(?: doing| looking| going)?$`).exec(text) ??
    new RegExp(`^(?:what|which|how many|are there any|do i have any|is there an?|any) ()${TIMER}(?: (?:do i have|are there|are running|are set|are on|running|is running|set|going|on))?(?: running| going| set| on)?$`).exec(text) ??
    new RegExp(`^when (?:is|does|will) (?:the |my )(?:@ )?(?:${LABEL} )?${TIMER} (?:done|up|over|end|ring|go off|finish|be done|finished)$`).exec(text);
  if (left !== null) {
    const label = left[1] || undefined;
    const isAboutTimers = new RegExp(`\\b(?:left|longer|remaining|to go|${TIMER})\\b`).test(text);
    if (isAboutTimers && (label === undefined || !NO_LABEL.test(label))) return { topic, do: "left", which: timerOf(label, seconds) };
  }

  const ONTO = `(?: (?:to|on|onto|for|with)(?: (?:the|my|that|this))?(?: ${LABEL})??(?: ${TIMER})?)?`;
  const add =
    new RegExp(`^(?:add|give(?: it| me)?|put)(?: on)?(?: another)? @(?: more)?(?: on)?${ONTO}$`).exec(text) ??
    new RegExp(`^(?:another @|@ (?:more|longer|extra))${ONTO}$`).exec(text) ??
    new RegExp(`^(?:extend|snooze|make)(?: (?:the|my|that|this))?(?: ${LABEL})??(?: ${TIMER})?(?: (?:by|for))? @(?: longer| more)?$`).exec(text) ??
    new RegExp(`^give (?:the|my|that|this)(?: ${LABEL})??(?: ${TIMER})?(?: another)? @(?: longer| more)?$`).exec(text);
  if (add !== null && seconds > 0) {
    const label = add[1];
    if (label === undefined || !NO_LABEL.test(label) || /^(?:it|that)$/.test(label)) return { topic, do: "add", seconds, which: timerOf(label, 0) };
  }
  return null;
};

const lengthOf = (timer: Timer): number => (timer.startedAt === undefined ? 0 : (Date.parse(timer.endsAt) - Date.parse(timer.startedAt)) / 1000);
const leftOf = (timer: Timer): number => (Date.parse(timer.endsAt) - Date.now()) / 1000;
const isRinging = (timer: Timer): boolean => leftOf(timer) <= 0;
/** "pasta timer", "10 minute timer" */
const nameOf = (timer: Timer): string => `${timer.label ?? spokenLength(lengthOf(timer)).replace(/s\b/g, "")} timer`;

const find = (timers: readonly Timer[], wanted: Which): Timer[] => {
  if (wanted === null) return [...timers];
  if ("id" in wanted) return timers.filter((timer) => timer.id === wanted.id);
  if ("seconds" in wanted) return timers.filter((timer) => Math.round(lengthOf(timer)) === wanted.seconds);
  return closest(wanted.label, timers.filter((timer) => timer.label !== undefined), (timer) => [timer.label ?? "", `${timer.label} timer`]);
};

/** Answers "which one?" with a timer's name or its length. */
const whichOf =
  (then: (which: Which, all: boolean) => ClockCommand) =>
  (said: string): ClockCommand | null => {
    const text = bareWords(said).replace(/^(?:the|my) /, "").replace(/ (?:one|timer|ones)$/, "");
    if (/^(?:all|both|all of them|both of them|every)$/.test(text)) return then(null, true);
    const seconds = secondsIn(text);
    return text === "" ? null : then(seconds > 0 ? { seconds } : { label: text }, false);
  };

export const runClock = (command: ClockCommand, { timers, device, timezone }: Pick<Home, "timers" | "device" | "timezone">): Answer => {
  const running = timers.list(device);
  const say = (text: string): Answer => ({ say: text });
  const format = (options: Intl.DateTimeFormatOptions) => formatLocal(timezone, options);
  const whichOne = (among: readonly Timer[], then: (which: Which, all: boolean) => ClockCommand): Answer => {
    const names = among.map((timer) => `the ${nameOf(timer)}`);
    if (new Set(names).size === names.length) return { say: `Which one: ${listOf(names, "or")}?`, hear: whichOf(then) };
    const at = (timer: Timer | undefined) => (timer === undefined ? null : then({ id: timer.id }, false));
    return {
      say: "Which one: the first to ring, or the last?",
      hear: (said) => (/\bfirst\b/.test(said) ? at(among[0]) : /\blast\b/.test(said) || (among.length === 2 && /\bsecond\b/.test(said)) ? at(among.at(-1)) : /^(?:all|both)\b/.test(bareWords(said)) ? then(null, true) : null),
    };
  };
  const unknown = (wanted: Which): Answer =>
    say(running.length === 0 ? "No timer is running." : `There's no ${wanted !== null && "label" in wanted ? wanted.label : "such"} timer. I have ${listOf(running.map((timer) => `the ${nameOf(timer)}`))}.`);

  switch (command.do) {
    case "time":
      return say(`It's ${format({ timeStyle: "short" })}.`);
    case "date":
      return say(`It's ${format({ weekday: "long", month: "long", day: "numeric" })}.`);

    case "start": {
      const { seconds } = command;
      // A second pasta timer is "pasta 2", so he can tell them apart.
      const taken = (name: string) => running.some((timer) => timer.label === name);
      const number = command.label === null || !taken(command.label) ? 1 : [2, 3, 4, 5, 6, 7, 8, 9].find((each) => !taken(`${command.label} ${each}`)) ?? 1;
      const label = number === 1 ? command.label : `${command.label} ${number}`;
      if (seconds === null) {
        const hear = (said: string): ClockCommand | null => {
          const answer = secondsIn(bareWords(said));
          return answer > 0 ? { ...command, seconds: answer } : null;
        };
        return { say: "For how long?", hear: (said) => hear(said) ?? minutesFrom(said, command) };
      }
      if (seconds > MAX_TIMER_SECONDS) return say("That's too long for me. A week is my limit.");
      try {
        timers.start(device, seconds, label);
      } catch (error) {
        return say(error instanceof Error ? error.message : "I couldn't start that timer.");
      }
      if (label === null) return say(`Timer set for ${spokenLength(seconds)}.`);
      return say(isTask(label) ? `Okay, in ${spokenLength(seconds)}: ${label}.` : `${capital(label)} timer set for ${spokenLength(seconds)}.`);
    }

    case "cancel-what":
      if (running.length === 0) return say("There's nothing to cancel.");
      return {
        say: running.length === 1 ? `Do you mean the ${nameOf(running[0] as Timer)}?` : "Do you mean the timers?",
        hear: (said) => (readAnswer(said) === "yes" || /\btimers?\b/.test(said) ? { topic: "clock", do: "cancel", which: null, all: true } : null),
      };

    case "cancel": {
      if (running.length === 0) return say("No timer is running.");
      let found = find(running, command.which);
      if (found.length === 0) return unknown(command.which);
      // "Stop the timer", with one ringing, means that one.
      if (command.which === null && !command.all && found.some(isRinging)) found = found.filter(isRinging);
      if (found.length > 1 && !command.all) return whichOne(found, (which, all) => ({ topic: "clock", do: "cancel", which, all }));
      found.forEach((timer) => timers.cancel(device, timer.id));
      const [only] = found;
      if (found.length > 1 || only === undefined) return say(found.length === running.length ? "All timers stopped." : "Those timers are stopped.");
      return say(command.which === null ? "Timer stopped." : `${capital(nameOf(only))} stopped.`);
    }

    case "pause":
    case "resume": {
      if (running.length === 0) return say("No timer is running.");
      const isPause = command.do === "pause";
      const named = find(running, command.which);
      if (named.length === 0) return unknown(command.which);
      const found = named.filter((timer) => !isRinging(timer) && (timer.pausedLeftMs === undefined) === isPause);
      const [only] = found;
      if (only === undefined) return say(isPause ? "It isn't running." : "It isn't paused.");
      if (found.length > 1 && !command.all) return whichOne(found, (which, all) => ({ topic: "clock", do: command.do, which, all }));
      found.forEach((timer) => (isPause ? timers.pause(device, timer.id) : timers.unpause(device, timer.id)));
      if (found.length > 1) return say(isPause ? "All timers paused." : "All timers are running again.");
      return say(isPause ? `Paused, with ${spokenLength(leftOf(only))} left.` : `Running again, with ${spokenLength(leftOf(only))} left.`);
    }

    case "left": {
      if (running.length === 0) return say("No timer is running.");
      const found = find(running, command.which);
      if (found.length === 0) return unknown(command.which);
      const [only] = found;
      if (found.length === 1 && only !== undefined) {
        if (isRinging(only)) return say(`Your ${nameOf(only)} is done.`);
        return say(`${only.pausedLeftMs === undefined ? "" : "It's paused, with "}${spokenLength(leftOf(only))} left${only.label === undefined ? "" : ` on ${only.label}`}.`);
      }
      return say(`${capital(listOf(found.map((timer) => (isRinging(timer) ? `the ${nameOf(timer)} is done` : `the ${nameOf(timer)} has ${spokenLength(leftOf(timer))} left`))))}.`);
    }

    case "add": {
      if (running.length === 0) return say("No timer is running.");
      let found = find(running, command.which);
      if (found.length === 0) return unknown(command.which);
      if (command.which === null && found.some(isRinging)) found = found.filter(isRinging);
      if (found.length > 1) return whichOne(found, (which) => ({ ...command, which }));
      const timer = timers.add(device, found[0]?.id ?? "", command.seconds);
      if (timer === null) return say("I couldn't change that timer.");
      return say(`${capital(spokenLength(command.seconds))} more. ${capital(spokenLength(leftOf(timer)))} left${timer.label === undefined ? "" : ` on ${timer.label}`}.`);
    }
  }
};

/** "Five", to "for how long?". */
const minutesFrom = (said: string, command: Extract<ClockCommand, { do: "start" }>): ClockCommand | null => {
  const text = bareWords(said).replace(/^for /, "");
  const number = isNumber(text) ? numberOf(text) : null;
  return number === null || number <= 0 ? null : { ...command, seconds: number * 60 };
};

/** "take out the trash", from a reminder, is something to do and not a name. */
export const isTask = (label: string): boolean => label.split(" ").length > 2;
