/**
 * Whether words are a clear yes, a clear no, or neither. Plain rules, not a
 * model: what is said here can start agents, so it must be predictable.
 *
 * A yes has to be the whole answer. "Yes, but in the other project", "yeah, no"
 * and "she said yes" are all unclear, and unclear counts as no. A bare "okay"
 * is unclear too: speech to text often hears it in silence.
 */
export type Verdict = "yes" | "no" | "unclear";

const YES = [
  "yes", "yeah", "yep", "yup", "sure", "absolutely", "definitely", "affirmative", "confirm", "confirmed",
  "do it", "go ahead", "go for it", "please do", "yes please", "sounds good", "of course", "lets do it", "send it",
  "thats right", "thats correct", "make it so",
];
const NO = [
  "no", "nope", "nah", "no way", "no thanks", "no thank you", "dont", "do not", "dont do it", "do not do it",
  "stop", "cancel", "cancel that", "cancel it", "never mind", "nevermind", "forget it", "not now", "not yet",
  "wait", "hold on", "hang on", "leave it", "negative", "absolutely not", "definitely not", "of course not",
];
/** Said around an answer without changing it. */
const FILLER = ["benny", "please", "uh", "um", "uhm", "er", "oh", "hey", "ok", "okay", "thanks", "thank you", "then", "that"];

const wordsOf = (text: string): string[] =>
  text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/['’‘`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);

const byLength = (phrases: string[]) => phrases.map((phrase) => phrase.split(" ")).sort((a, b) => b.length - a.length);
const YES_PHRASES = byLength(YES);
const NO_PHRASES = byLength(NO);

const match = (words: string[], at: number, phrases: string[][]): number =>
  phrases.find((phrase) => phrase.every((word, i) => words[at + i] === word))?.length ?? 0;

/** `echo` holds phrases that may follow a yes, such as "send it", but say nothing alone. */
export const readAnswer = (text: string, echo: string[] = []): Verdict => {
  const fillers = byLength([...FILLER, ...echo]);
  const words = wordsOf(text);
  if (words.length === 0 || words.length > 8) return "unclear";
  let yes = false;
  let no = false;
  for (let at = 0; at < words.length; ) {
    const lengths = { no: match(words, at, NO_PHRASES), yes: match(words, at, YES_PHRASES) };
    const filler = match(words, at, fillers);
    if (filler > Math.max(lengths.no, lengths.yes)) at += filler;
    else if (lengths.no > 0 && lengths.no >= lengths.yes) {
      no = true;
      at += lengths.no;
    } else if (lengths.yes > 0) {
      yes = true;
      at += lengths.yes;
    } else if (filler > 0) at += filler;
    else return "unclear";
  }
  // "Yeah, no" is nobody's clear anything.
  return yes === no ? "unclear" : yes ? "yes" : "no";
};
