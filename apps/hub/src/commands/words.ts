/** Reading words with plain rules: what was said, how much, how long, and which name it comes closest to. */

/**
 * Lower case, no accents, no punctuation. Where the sentence paused, which speech to
 * text writes as a comma or a full stop, there is a "|".
 */
export const flatten = (text: string): string =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’‘`´]/g, "")
    .replace(/%/g, " percent ")
    .replace(/&/g, " and ")
    .replace(/(\d)[.](?=\d)/g, "$1·")
    .replace(/[.,;:!?…]+/g, " | ")
    .replace(/[^\p{L}\p{N}|·]+/gu, " ")
    .replaceAll("·", ".")
    .replace(/(\d)(?=(?:h|hrs?|m|mins?|s|secs?)\b)/g, "$1 ")
    .replace(/\| (?:\| )+/g, "| ")
    .replace(/\s+/g, " ")
    .replace(/^[| ]+|[| ]+$/g, "");

/** Without the pauses. */
export const joined = (text: string): string => text.replaceAll("|", " ").replace(/\s+/g, " ").trim();

// POLITE WORDS AND HIS NAME

const NAME = "(?:benny|bennie|benni|benney|beni|bennys)";
/** What the recogniser writes for his name. Only taken for it after a greeting or before a pause. */
const NAME_ISH = "(?:penny|denny|bunny|ben|danny|jenny|kenny|lenny|betty|vinnie|benji|any)";
const HAIL = "(?:hey|hi|hello|yo|oh|ok|okay)";
const OPENER = new RegExp(
  `^(?:${[
    `(?:${HAIL} )?${NAME}\\b`,
    `${HAIL} ${NAME_ISH}\\b`,
    `${NAME_ISH} \\|`,
    "(?:no|yes|yeah|yep) \\|",
    "(?:can|could|would|will) you(?: please)?(?: mind)?(?: just)?",
    "(?:can|could) (?:we|i)(?: please)?(?: have| get)?",
    "(?:i|id|i would) (?:want|like|love|need)(?: for)?(?: you)? to",
    "i wanna|wanna|go ahead and|lets|let us|try to|do me a favou?r and|i said|do you mind|would you mind",
    `${HAIL}|so|well|and|um+|uh+|uhm|er|erm|hm+|now|then|please|just|alright|all right|actually|quickly|listen|sorry`,
  ].join("|")})(?= |$|\\|)[ |]*`,
);
const ENDER = new RegExp(`^(.+?)[ |]+(?:please|thanks|thank you|thx|\\| ${NAME})$`);
/** These can end a song title, so they stay on in a sentence that names one. */
const LOOSE_ENDER = new RegExp(
  `^(.+?)[ |]+(?:${NAME}|for me|right now|now|(?:will|would|can|could) you|ok|okay|again|real quick|quickly|if you can|as well|too|buddy|man|dude)$`,
);

/** Takes one polite word or his name off the front. The same text when there is none. */
export const withoutOpener = (text: string): string => text.replace(OPENER, "").trim();

export const withoutEnder = (text: string, namesTitle: boolean): string => {
  for (let now = text; ; ) {
    const next = ENDER.exec(now)?.[1] ?? (namesTitle ? null : LOOSE_ENDER.exec(now)?.[1]) ?? now;
    // "Play thank you" names a song.
    if (next === now || now === "play thank you" || (namesTitle && !next.includes(" "))) return now;
    now = next;
  }
};

/** An answer or a name with nothing around it. */
export const bareWords = (text: string): string => {
  let now = text;
  for (let next = withoutOpener(now); next !== now && next !== ""; next = withoutOpener(now)) now = next;
  return joined(withoutEnder(now, false));
};

// NUMBERS

const ONES = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen",
  "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SMALL = `(?:(?:${TENS.join("|")})(?: (?:${ONES.slice(1, 10).join("|")}))?|${[...ONES].reverse().join("|")})`;
/** A number in digits or words, up to 199. */
export const NUMBER = `(?:\\d+(?:\\.\\d+)?|(?:(?:a|one) )?hundred(?: (?:and )?${SMALL})?|${SMALL})`;

export const numberOf = (text: string): number | null => {
  if (/^\d+(?:\.\d+)?$/.test(text)) return Number(text);
  let total = 0;
  for (const word of text.replace(/^(?:a|one) (?=hundred)/, "").replace(" and ", " ").split(" ")) {
    const tens = TENS.indexOf(word);
    const value = word === "hundred" ? 100 : tens >= 0 ? tens * 10 + 20 : ONES.indexOf(word);
    if (value < 0) return null;
    total += value;
  }
  return total;
};

/** "To half", "all the way up" and "max" as percents. Only at the end, where they can't be part of a name. */
export const withLevels = (text: string): string =>
  text
    .replace(/(?: (?:to|at|on))? (?:the )?(?:full|max|maximum|highest)(?: (?:brightness|volume|power|blast|level))?$/, " to 100 percent")
    .replace(/(?: (?:to|at|on))? (?:the )?(?:min|minimum|lowest)(?: (?:brightness|volume|level))?$/, " to 1 percent")
    .replace(/ all the way up$| as (?:bright|loud|high) as (?:possible|it goes|they go|it gets)$/, " to 100 percent")
    .replace(/ all the way down$| as (?:dim|dark|low) as (?:possible|it goes|they go|it gets)$/, " to 1 percent")
    .replace(/ (?:to|at|on) (?:a )?(?:half|half ?way)(?: (?:brightness|volume|power))?$/, " to 50 percent")
    .replace(/ (?:to|at|on) (?:a )?quarter(?: (?:brightness|volume|power))?$/, " to 25 percent");

const HOW_MUCH = /(?: (?:just|by))? (?:a )?(little bit|tiny bit|little|bit|touch|tad|slightly|lot|way|much|whole lot)(?: more)?(?= |$)/;
/** "A bit" and "a lot", taken out of the sentence. */
export const howMuch = (text: string): { readonly text: string; readonly size: "small" | "usual" | "big" } => {
  const size = HOW_MUCH.exec(text)?.[1];
  return { text: text.replace(HOW_MUCH, ""), size: size === undefined ? "usual" : /lot|way|much/.test(size) ? "big" : "small" };
};

const UNIT = "(?:seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)";
const AMOUNT = `(?:${NUMBER}(?: and (?:a )?half)?|half an?|(?:a )?quarter of an|three quarters of an|(?:a )?couple(?: of)?|an?)`;
const PART = `${AMOUNT} ${UNIT}(?: and (?:a )?(?:half|quarter)\\b(?! of))?`;
/** "1 hour and 20 minutes", "an hour and a half", "90 seconds" */
export const LENGTH = `\\b${PART}\\b(?:(?: and)? ${PART}\\b)*`;

const PARTS = new RegExp(`\\b(${AMOUNT}) (${UNIT})(?: and (?:a )?(half|quarter)\\b(?! of))?\\b`, "g");

const amountOf = (text: string): number | null => {
  if (/^an?$/.test(text)) return 1;
  if (/^half/.test(text)) return 0.5;
  if (/quarter/.test(text)) return text.startsWith("three") ? 0.75 : 0.25;
  if (/couple/.test(text)) return 2;
  const whole = numberOf(text.replace(/ and (?:a )?half$/, ""));
  return whole === null ? null : whole + (/ half$/.test(text) ? 0.5 : 0);
};

/** All the lengths of time in it, added up. 0 when there is none. */
export const secondsIn = (text: string): number => {
  let total = 0;
  for (const [, amount = "", unit = "", more] of joined(flatten(text)).matchAll(PARTS)) {
    const size = unit.startsWith("h") ? 3600 : unit.startsWith("m") ? 60 : 1;
    total += ((amountOf(amount) ?? 0) + (more === undefined ? 0 : more === "half" ? 0.5 : 0.25)) * size;
  }
  return Math.round(total);
};

/** "4 minutes and 10 seconds" */
export const spokenLength = (seconds: number): string => {
  const left = Math.max(0, Math.round(seconds));
  const parts = [
    [Math.floor(left / 3600), "hour"],
    [Math.floor((left % 3600) / 60), "minute"],
    [left % 60, "second"],
  ] as const;
  const said = parts.filter(([count]) => count > 0).map(([count, unit]) => `${count} ${unit}${count === 1 ? "" : "s"}`);
  return said.length === 0 ? "no time" : listOf(said);
};

// NAMES

/** "a, b and c" */
export const listOf = (items: readonly string[], word = "and"): string =>
  items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} ${word} ${items.at(-1)}`;

const NUMBER_WORDS = new RegExp(`\\b${NUMBER}\\b`, "g");

/** A name with everything gone that people and recognisers write in more than one way: "Bed-Room 2" is "bedroom two". */
const keyOf = (name: string): string =>
  joined(flatten(name))
    .replace(NUMBER_WORDS, (number) => String(numberOf(number) ?? number))
    .replace(/^(?:the|my|an?) (?=.)/, "")
    .replaceAll(" ", "");

/** How many letters differ. */
const distance = (a: string, b: string): number => {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min((row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1, (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return row[b.length] ?? 0;
};

/** Letters a recogniser may get wrong in a word this long. None in a short one, where another word is too close. */
const slack = (length: number): number => (length < 5 ? 0 : length < 9 ? 1 : length < 14 ? 2 : 3);

/** 0 for the same name, a small number for a slip of the recogniser, null for another name. */
export const offBy = (said: string, name: string): number | null => {
  const [a, b] = [keyOf(said), keyOf(name)];
  if (a === "" || b === "") return null;
  const off = distance(a, b);
  return off <= slack(Math.min(a.length, b.length)) ? off : null;
};

/** The things whose name comes closest. More than one when they are equally close, none when nothing is close. */
export const closest = <T>(said: string, things: readonly T[], namesOf: (thing: T) => readonly string[]): T[] => {
  const scored = things.flatMap((thing) => {
    const offs = namesOf(thing).flatMap((name) => offBy(said, name) ?? []);
    return offs.length === 0 ? [] : [{ thing, off: Math.min(...offs) }];
  });
  const best = Math.min(...scored.map(({ off }) => off));
  return scored.filter(({ off }) => off === best).map(({ thing }) => thing);
};

export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
