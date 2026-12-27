import { LIGHT_COLORS, type Lights, type ManyLightChange } from "../lights.ts";
import type { Answer, Command, Home } from "./command.ts";
import { bareWords, capital, closest, howMuch, joined, listOf, NUMBER, numberOf, withLevels } from "./words.ts";

/** Which lights, as he said it. Names are looked up when it runs. */
export type Where =
  | { readonly all: true; readonly but: readonly string[] }
  | { readonly names: readonly string[] }
  /** "It": what the sentence was about before, or else whatever is on. */
  | { readonly it: true }
  /** "In here". Nobody told him which room he is in. */
  | { readonly here: true };

export type LightsCommand = { readonly topic: "lights" } & (
  | { readonly do: "set"; readonly where: Where; readonly power?: "on" | "off"; readonly brightness?: number; readonly color?: string; readonly look?: string }
  | { readonly do: "step"; readonly where: Where; readonly by: number }
  | { readonly do: "status"; readonly where: Where }
  | { readonly do: "names" }
  /** "Turn it off" and "set it to 30 percent" fit the lights and the music. */
  | { readonly do: "which"; readonly lights: LightsCommand; readonly music: Command }
);

const COLOR_WORDS: Record<string, string> = {
  ...Object.fromEntries(LIGHT_COLORS.map((color) => [color, color])),
  white: "neutral white", normal: "neutral white", "normal white": "neutral white", "regular white": "neutral white", "plain white": "neutral white", "natural white": "neutral white",
  warm: "warm white", warmer: "warm white", cozy: "warm white", cosy: "warm white", "soft white": "warm white", candlelight: "warm white",
  cool: "cool white", cooler: "cool white", cold: "cool white", colder: "cool white", "cold white": "cool white", daylight: "cool white", "bright white": "cool white",
  turquoise: "teal", gold: "amber", golden: "amber", rose: "pink",
};
const COLOR = `(${Object.keys(COLOR_WORDS).sort((a, b) => b.length - a.length).join("|")})`;
const N = `(${NUMBER})`;
const CHANGE = "(?:turn|switch|put|set|make|change|bring|get|have)";
const FLIP = "(?:turn|switch|shut|put|flip|power|get|have|leave|keep)";

/** Words that show a piece of the sentence is no name of a light. */
const NOT_A_NAME =
  /\b(?:on|off|to|by|percent|turn|switch|shut|put|set|make|change|play|pause|stop|skip|dim|brighten|start|cancel|give|tell|ask|dont|do|not|never|benny|hey|hi|hello|please|music|musics|songs?|tracks?|volume|sound|playlists?|albums?|radio|timers?|alarms?|agents?|weather|what|whats|which|who|how|hows|why|when|is|are|am|was|i|im|you|your|me|it|its|if|because|minutes?|seconds?|hours?|then|also|mood|at|tomorrow|tonight|later|every|until|after|before|noon|midnight|again|now|thanks|thank|ok|okay|quickly|right now|buddy|man|dude)\b/;
const EVERYTHING = /^(?:(?:whole|entire) )?(?:lights?|lamps?|lighting|bulbs?|brightness|light level|house|apartment|flat|place|home|rooms)(?: (?:in|of|around) (?:the |my )?(?:(?:whole|entire) )?(?:house|apartment|flat|place|home))?$/;
const DETERMINERS = /^(?:(?:all|both|every|each|of|the|my|our|this|that|these|those|any|other) )+/;
const ALL: Where = { all: true, but: [] };
const IT: Where = { it: true };

const namesIn = (text: string): string[] | null => {
  const names = text.split(/ and | \| /).map((name) => name.trim().replace(DETERMINERS, "").replace(/^(?:lights?|lamps?) (?:in|of) (?:the |my )?/, ""));
  return names.every((name) => name !== "" && name.split(" ").length <= 5 && !NOT_A_NAME.test(name)) ? names : null;
};

const readWhere = (text: string): Where | null => {
  const [kept = "", except, ...more] = text.trim().split(/ (?:except(?: for)?|but(?: not)?|apart from|other than|besides) /);
  if (more.length > 0) return null;
  if (/^(?:it|them|that|this|these|those|that one|this one)$/.test(kept)) return except === undefined ? IT : null;
  if (/(?:^| )(?:in here|this room|in the room|here)$/.test(kept) && namesIn(kept.replace(/ ?(?:in )?(?:here|this room|the room)$/, "") || "lights") !== null) return { here: true };
  const isAll = /^(?:it all|all|all of (?:it|them)|every ?thing|anything)$/.test(kept) || EVERYTHING.test(kept.replace(DETERMINERS, ""));
  if (isAll) {
    const but = except === undefined ? [] : namesIn(except);
    return but === null ? null : { all: true, but };
  }
  if (except !== undefined) return null;
  const names = namesIn(kept.replace(/^(?:the )?(?:brightness|light level|color|colour) (?:of|in|for) /, "").replace(/ (?:brightness|color|colour)$/, ""));
  return names === null ? null : names.some((name) => EVERYTHING.test(name)) ? ALL : { names };
};

const topic = "lights" as const;
const isIt = (where: Where): boolean => "it" in where;

export const readLights = (said: string): LightsCommand | null => {
  const { text: plain, size } = howMuch(said);
  // "Turn everything off but the desk" has the exception last.
  const text = withLevels(said).replace(/^(.+?) (on|off) ((?:except|but|apart from|other than|besides)\b.+)$/, "$1 $3 $2");
  /** Tries one form of sentence. The piece called `w` is which lights. */
  const match = (form: string, from = text): { readonly where: Where | null; readonly groups: Record<string, string | undefined> } | null => {
    const found = new RegExp(`^(?:${form})$`).exec(from);
    if (found === null) return null;
    const groups = found.groups ?? {};
    const where = groups["w"] === undefined ? null : readWhere(groups["w"]);
    return groups["w"] !== undefined && where === null ? null : { where, groups };
  };

  // Questions first: "is the kitchen on" would also read as "… on".
  const asked =
    match("(?:is|are) (?:there )?(?:any )?(?:of )?(?<w>.+?)(?: still| all)? (?:on|off)") ??
    match("(?:which|what) (?:lights?|lamps?)(?: are| is)?(?: still)? on") ??
    match("(?:did i|have i) (?:leave|left) (?<w>.+) on") ??
    match("how bright (?:is|are) (?<w>.+)");
  if (asked !== null) return { topic, do: "status", where: asked.where ?? ALL };
  if (match("(?:what|which) (?:lights|lamps|rooms) (?:do i have|are there|can you control|do you know|do you have|have you got)")) return { topic, do: "names" };

  const by = match(`(?<verb>dim|lower|reduce|decrease|darken|brighten|raise|increase|turn down|turn up|bring down|bring up)(?: (?<w>.+?))? by (?<n>${NUMBER})(?: percent)?`) ?? match(`(?:turn|bring) (?<w>.+?) (?<verb>up|down) by (?<n>${NUMBER})(?: percent)?`);
  if (by !== null) {
    const isUp = /up$|brighten|raise|increase/.test(by.groups["verb"] ?? "");
    return { topic, do: "step", where: by.where ?? IT, by: (numberOf(by.groups["n"] ?? "") ?? 0) * (isUp ? 1 : -1) };
  }

  const TINT = `(?<c>${COLOR.slice(1, -1)})`;
  const AT = `(?: (?:at |and )?(?<n>${NUMBER}) percent)?`;
  const tint =
    match(`(?:(?:turn|switch|put) on|give me|set|make|use|i want)?(?: ?(?:the|some|a))? ?${TINT} (?:lights?|lighting)(?: (?:in|for) (?<w>.+?))?${AT}`) ??
    match(`${TINT} (?:in|for) (?<w>.+?)${AT}`) ??
    match(`(?:(?:${CHANGE}|paint|color|colour)(?: on)? )?(?<w>.+?)(?: on)?(?: (?:to|in|into))?(?: (?:color|colour|a))? ${TINT}(?: (?:light|color|colour))?${AT}`);
  if (tint !== null) {
    const amount = numberOf(tint.groups["n"] ?? "");
    const color = COLOR_WORDS[tint.groups["c"] ?? ""] ?? "";
    return { topic, do: "set", where: tint.where ?? ALL, color, ...(amount === null || amount === 0 ? {} : { brightness: amount }) };
  }

  const level =
    match(`(?:${CHANGE} on|switch on) (?<w>.+?) (?:to|at) (?<n>${NUMBER})(?: percent)?`) ??
    match(`(?:${CHANGE}) (?<w>.+?) on (?:to|at) (?<n>${NUMBER})(?: percent)?`) ??
    match(`(?:${CHANGE}|dim|brighten|lower|raise)(?: (?<w>.+?))?(?: up| down)? (?:to|at) (?<n>${NUMBER})(?: percent)?`) ??
    match(`(?:(?:${CHANGE}|dim|brighten|lower|raise) )?(?<w>.+?)(?: (?:to|at|on))? (?<n>${NUMBER}) percent`) ??
    match(`(?:dim|brighten)(?: (?<w>.+?))? (?<n>${NUMBER}) percent`);
  if (level !== null) {
    const amount = numberOf(level.groups["n"] ?? "") ?? 0;
    const where = level.where ?? IT;
    const set: LightsCommand = amount === 0 ? { topic, do: "set", where, power: "off" } : { topic, do: "set", where, brightness: amount };
    const isLights = !isIt(where) || /^(?:dim|brighten)/.test(text);
    return isLights ? set : { topic, do: "which", lights: set, music: { topic: "music", do: "volume", to: amount } };
  }

  const power =
    match(`${FLIP}(?: back)? (?<p>on|off|out) (?<w>.+)`) ??
    match(`${FLIP} (?<w>.+?)(?: back| all| completely)? (?<p>on|off|out)`) ??
    match("(?<w>.+?) (?<p>on|off|out)") ??
    match("(?:kill|cut|shut|(?<p>light up)) (?<w>.+)");
  if (power !== null && power.where !== null) {
    const isOn = /on|light up/.test(power.groups["p"] ?? "off");
    const set: LightsCommand = { topic, do: "set", where: power.where, power: isOn ? "on" : "off" };
    return isIt(power.where) ? { topic, do: "which", lights: set, music: { topic: "music", do: "control", action: isOn ? "resume" : "pause" } } : set;
  }
  if (/^(?:turn|switch|shut) (?:on|off)$/.test(text)) return readLights(`${text} it`);

  const step =
    match("(?<d>dim|darken|lower|brighten|raise)(?: up)?(?: (?<w>.+))?", plain) ??
    match("(?:turn|bring|put) (?<d>up|down) (?<w>.+)", plain) ??
    match("(?:turn|bring|put) (?<w>.+) (?<d>up|down)", plain) ??
    match("(?:make )?(?:(?<w>.+) )?(?<d>brighter|lighter|dimmer|darker|less bright)", plain) ??
    match("(?<w>.+) (?<d>up|down)", plain) ??
    match("(?<w>.+) (?:is|are) (?:too |so |really |pretty |very )?(?<d>dark|bright)", said) ??
    match("(?:its |it is )?(?:too |so |really |pretty |very )?(?<d>dark|bright)(?: in (?:here|(?<w>.+)))?", said);
  if (step !== null) {
    const isUp = /^(?:brighten|raise|up|brighter|lighter|dark)$/.test(step.groups["d"] ?? "");
    const amount = size === "small" ? 10 : size === "big" ? 40 : 20;
    return { topic, do: "step", where: step.where ?? IT, by: isUp ? amount : -amount };
  }

  const look =
    match("(?:set|turn on|switch on|put on|switch to|change to|use|activate|start|do|show|give me)(?: (?<w>.+?) (?:to|on))?(?: the| a)? (?<l>.+?) (?:preset|scene|look|mode|effect|theme|lighting|lights)(?: (?:in|on|for) (?<w2>.+))?") ??
    match("(?:the )?(?<l>.+?) (?:preset|scene|mode)(?: (?:in|on|for) (?<w2>.+))?") ??
    match("(?:set|turn|switch|change|put) (?<w>.+?) (?:to|on)(?: the)? (?<l>.+)");
  if (look !== null) {
    const name = look.groups["l"] ?? "";
    const where = look.groups["w2"] === undefined ? look.where : readWhere(look.groups["w2"]);
    if (where === null && look.groups["w2"] !== undefined) return null;
    if (!NOT_A_NAME.test(name) && !/\b(?:the|with|a|some|for|in)\b/.test(name) && name.split(" ").length <= 4) return { topic, do: "set", where: where ?? ALL, look: name };
  }
  return null;
};

type Known = ReturnType<Lights["targets"]>[number];

/** The lights a name fits: the same name, or else names that hold every word of it, or else a slip of the recogniser. */
const find = (spoken: string, known: readonly Known[]): Known[] => {
  const said = spoken.toLowerCase();
  const name = said.replace(/ (?:lights?|lamps?|ones?)$/, "");
  const namesOf = ({ name: own }: Known) => [own, own.replace(/ (?:lights?|lamps?)$/i, "")];
  const near = [...closest(said, known, namesOf), ...closest(name, known, namesOf)];
  const words = (text: string) => joined(text.toLowerCase()).split(" ");
  const holding = known.filter((each) => words(name).every((word) => words(each.name).includes(word)));
  const exact = near.filter((each) => namesOf(each).some((own) => [said, name].includes(own.toLowerCase())));
  const found = [...new Set(exact.length > 0 ? exact : holding.length > 0 ? holding : near)];
  // A room and a lamp of the same name: the room, as everywhere else.
  const rooms = found.filter((each) => each.kind === "group");
  return exact.length > 0 && rooms.length > 0 ? rooms.slice(0, 1) : found;
};

const which = (options: readonly Known[], then: (names: readonly string[]) => LightsCommand): Answer => ({
  say: options.length > 5 ? "Which one do you mean? A few have that name." : `Which one: ${listOf(options.map(({ name }) => name), "or")}?`,
  hear: (said) => {
    const text = bareWords(said).replace(/^(?:the|my) /, "");
    if (/^(?:all|both|all of them|both of them)$/.test(text)) return then(options.map(({ name }) => name));
    const [only, ...others] = text === "" ? [] : find(text, options);
    return only === undefined || others.length > 0 ? null : then([only.name]);
  },
});

/** The lights he meant, by their real names, or what to ask or say instead. Null targets are all of them. */
const locate = (command: Extract<LightsCommand, { where: Where }>, lights: Lights): { readonly targets: string[] | null; readonly name: string; readonly kind?: "light" } | Answer => {
  const known = lights.targets();
  const { where } = command;
  const again = (names: readonly string[]): LightsCommand => ({ ...command, where: { names } });
  const rooms = lights.panel().rooms.flatMap((room) => known.filter((each) => each.kind === "group" && each.name === room.name));
  if ("it" in where) return { targets: null, name: "Lights" };
  if ("here" in where) return which(rooms, again);
  const wanted = "all" in where ? where.but : where.names;
  const found: Known[] = [];
  for (const [at, name] of wanted.entries()) {
    const options = find(name, known);
    const [only] = options;
    if (only === undefined) {
      if (/^(?:tv|television|telly)$/.test(name)) return { say: "I can put music on the TV, but I can't switch it on or off." };
      const names = (rooms.length > 0 ? rooms : known).map((each) => each.name);
      return { say: `I don't know a light called ${name}. There's ${listOf(names.slice(0, 8))}.` };
    }
    if (options.length > 1) return which(options, (names) => again([...wanted.slice(0, at), ...names, ...wanted.slice(at + 1)]));
    found.push(only);
  }
  const names = listOf(found.map((each) => each.name));
  if (!("all" in where)) return found.some((each) => each.isEverything) ? { targets: null, name: "Lights" } : { targets: found.map((each) => each.name), name: names };
  if (found.length === 0) return { targets: null, name: "Lights" };
  const left = new Set(found.flatMap((each) => each.bulbs));
  const whole = known.find((each) => each.isEverything)?.bulbs ?? known.flatMap((each) => each.bulbs);
  const rest = [...new Set(whole)].filter((bulb) => !left.has(bulb));
  return rest.length === 0 ? { say: "Then there's no light left." } : { targets: rest, kind: "light", name: `Everything but ${names}` };
};

export const runLights = async (command: LightsCommand, { lights }: Pick<Home, "lights">): Promise<Answer> => {
  if (command.do === "which") {
    const { lights: ofLights, music } = command;
    return {
      say: "The lights or the music?",
      hear: (said) => (/\b(?:lights?|lamps?)\b/.test(said) ? ofLights : /\b(?:music|songs?|volume|sound|tv)\b/.test(said) ? music : null),
    };
  }
  if (command.do === "names") {
    const { rooms, lamps } = lights.panel();
    const inRooms = new Set(rooms.flatMap((room) => room.lamps));
    const names = [...rooms, ...lamps.filter((lamp) => !inRooms.has(lamp.name))].map(({ name }) => name);
    lights.targets();
    return { say: names.length === 0 ? "No lamps are paired yet." : `There's ${listOf(names)}.` };
  }
  const place = locate(command, lights);
  if ("say" in place) return place;
  const { targets, kind, name } = place;
  const isAre = targets === null || targets.length > 1 ? "are" : "is";
  const subject = targets === null ? "The lights" : name;

  if (command.do === "status") {
    const { lamps } = lights.panel();
    const bulbs = targets === null ? lamps.map((lamp) => lamp.name) : lights.targets().filter((each) => targets.includes(each.name)).flatMap((each) => each.bulbs);
    const lit = lamps.filter((lamp) => lamp.on === true && bulbs.includes(lamp.name)).map((lamp) => lamp.name);
    if (lit.length === 0) return { say: targets === null ? "All the lights are off." : `${subject} ${isAre} off.` };
    const brightness = lights.brightness(targets);
    const at = brightness === null ? "" : `, at ${brightness} percent`;
    if (lit.length === bulbs.length) return { say: targets === null ? `All the lights are on${at}.` : `${subject} ${isAre} on${at}.` };
    // A room that is all on counts as one name.
    const whole = targets === null ? lights.panel().rooms.filter((room) => room.lit === room.of) : [];
    const names = [...whole.map((room) => room.name), ...lit.filter((lamp) => !whole.some((room) => room.lamps.includes(lamp)))];
    return { say: names.length > 6 ? `${lit.length} of ${bulbs.length} lamps are on.` : `${listOf(names)} ${names.length === 1 ? "is" : "are"} on. The rest is off.` };
  }

  const change = async (what: Omit<ManyLightChange, "targets" | "kind">, done: string): Promise<Answer> => {
    const { answered, of } = await lights.change({ targets, ...(kind === undefined ? {} : { kind }), ...what });
    if (answered === 0) return { say: `${subject} ${of === 1 || isAre === "is" ? "isn't" : "aren't"} answering.` };
    return { say: answered < of ? `${done} ${answered} of ${of} lights followed.` : done };
  };

  if (command.do === "step") {
    const now = lights.brightness(targets);
    if (now === null) return { say: `${subject} ${isAre} off right now.` };
    const next = Math.min(100, Math.max(5, now + command.by));
    if (command.by > 0 ? now >= 100 : now <= 5) return { say: command.by > 0 ? "That's as bright as it gets." : "That's as dim as it gets." };
    return change({ brightness: next }, `${name} at ${next} percent.`);
  }

  const { power, brightness, color, look } = command;
  if (brightness !== undefined && brightness > 100) return { say: "A hundred percent is as bright as it gets." };
  if (look !== undefined) {
    const looks = lights.panel().looks;
    const [found, ...others] = closest(look, looks, (each) => [each]);
    if (found === undefined || others.length > 0) return { say: looks.length === 0 ? "I don't know any light presets." : `I don't know a light preset called ${look}. There's ${listOf(looks.slice(0, 10))}.` };
    return change({ preset: found }, targets === null ? `${found} it is.` : `${found} in ${name}.`);
  }
  if (color !== undefined) return change({ color, brightness }, `${name} in ${color}${brightness === undefined ? "" : `, at ${brightness} percent`}.`);
  if (brightness !== undefined) return change({ brightness }, `${name} at ${brightness} percent.`);
  return change({ power }, `${capital(name)} ${power === "off" ? "off" : "on"}.`);
};

/** "Turn on rainbow" names no light, but a preset. */
export const asLook = (command: LightsCommand, { lights }: Pick<Home, "lights">): LightsCommand => {
  if (command.do !== "set" || command.power !== "on" || !("names" in command.where) || command.where.names.length !== 1) return command;
  const [name = ""] = command.where.names;
  if (!lights.isSetUp || find(name, lights.targets()).length > 0) return command;
  return closest(name, lights.panel().looks, (each) => [each]).length === 1 ? { topic, do: "set", where: ALL, look: name } : command;
};
