/** Cuts streamed text into sentences as soon as each one is complete, so he can start talking on the first. */
const ABBREVIATION = /(?:^|[\s("“])(?:mr|mrs|ms|dr|prof|st|sr|jr|vs|etc|approx|dept|e\.g|i\.e|[A-Z])\.$/i;
/** "Well…" and "5 p.m." may be the end or the middle. What comes next tells. */
const OPEN_END = /(?:…|\.\.|\p{L}\.\p{L}\.)$/u;
const END = /[.!?…]+["”’')\]]*(?=\s)|\n+/g;
/** A sentence longer than this is spoken in parts, so the first words don't wait for the last. */
const LONG = 220;

const readable = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);

export class Sentences {
  private buffer = "";

  push(text: string): string[] {
    this.buffer += text;
    const found: string[] = [];
    for (let cut = this.next(); cut > 0; cut = this.next()) {
      found.push(this.buffer.slice(0, cut).trim());
      this.buffer = this.buffer.slice(cut);
    }
    return found.filter(readable);
  }

  /** Nothing more is coming for now, so what is left is a sentence too. */
  end(): string[] {
    const found = [...this.push(""), this.buffer.trim()].filter(readable);
    this.buffer = "";
    return found;
  }

  private next(): number {
    END.lastIndex = 0;
    for (let match = END.exec(this.buffer); match !== null; match = END.exec(this.buffer)) {
      const end = match.index + match[0].length;
      const before = this.buffer.slice(0, end);
      if (match[0] === "." && ABBREVIATION.test(before)) continue;
      if (OPEN_END.test(before)) {
        const after = this.buffer.slice(end).trimStart()[0];
        if (after === undefined) return 0;
        if (/\p{Ll}/u.test(after)) continue;
      }
      if (readable(before)) return end;
    }
    if (this.buffer.length <= LONG) return 0;
    const start = this.buffer.slice(0, LONG);
    const pause = Math.max(start.lastIndexOf(", "), start.lastIndexOf("; "), start.lastIndexOf(": "));
    return pause > LONG / 3 ? pause + 1 : start.lastIndexOf(" ") > 0 ? start.lastIndexOf(" ") : LONG;
  }
}

export const splitSentences = (text: string): string[] => {
  const sentences = new Sentences();
  return [...sentences.push(text), ...sentences.end()];
};
