import { randomUUID } from "node:crypto";
import { log } from "./log.ts";
import { visible } from "./text.ts";
import { readAnswer } from "./yesno.ts";

/**
 * The one way to do anything that starts or replies to agent work, approves,
 * sends or deletes.
 *
 * Claude can only propose. The gate freezes the action, reads it back with words
 * it wrote itself, and waits for Josh's clear yes. Then it mints a ticket for that
 * exact action. The code that performs an action takes a ticket and redeems it
 * here, so a path that skips the question has nothing to redeem and throws.
 */
export type Action =
  | { readonly kind: "agent.start"; readonly projectId: string; readonly project: string; readonly message: string }
  | { readonly kind: "agent.reply"; readonly threadId: string; readonly title: string; readonly message: string }
  | {
      readonly kind: "agent.answer";
      readonly threadId: string;
      readonly title: string;
      readonly requestId: string;
      readonly questionId: string;
      readonly question: string;
      readonly message: string;
    }
  | { readonly kind: "agent.stop"; readonly threadId: string; readonly title: string }
  | { readonly kind: "memory.forget"; readonly memories: readonly { readonly id: number; readonly text: string }[] }
  | { readonly kind: "memory.add"; readonly text: string };

export type Closed = "yes" | "no" | "unclear" | "expired" | "interrupted" | "gone";

export interface Ask {
  readonly id: string;
  readonly question: string;
  readonly detail?: string;
  readonly openedAt: number;
  readonly expiresAt: number;
}

/**
 * Proof that Josh said yes to one action. The action itself stays inside the
 * gate, so a ticket made or altered anywhere else is worth nothing.
 */
export class Ticket {
  constructor(
    readonly ask: string,
    readonly kind: Action["kind"],
  ) {}
}

/** How a question ended. The ticket is there only after a clear yes in time. */
export interface Ending {
  readonly how: Closed;
  readonly ticket: Ticket | null;
}

export interface Heard {
  readonly text: string;
  readonly confidence: number;
  /** When he started speaking or typing. An answer can't be older than its question. */
  readonly startedAt: number;
}

interface Pending {
  readonly ask: Ask;
  readonly device: string;
  readonly action: Action;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly onClose: (how: Closed) => void;
}

/** A question can be read back whole up to here, about half a minute. Nobody checks more than that by ear. */
export const MAX_READ_BACK = 500;

const freeze = <T>(value: T): T => {
  if (value !== null && typeof value === "object") Object.values(value).forEach(freeze);
  return Object.freeze(value);
};

const allStrings = (value: unknown): string[] =>
  typeof value === "string"
    ? [value]
    : value !== null && typeof value === "object"
      ? Object.values(value).flatMap(allStrings)
      : [];

/** The words that will leave the hub or be kept, if he says yes. */
const wordsUsed = (action: Action): string | null =>
  action.kind === "memory.forget" || action.kind === "agent.stop" ? null : action.kind === "memory.add" ? action.text : action.message;

/**
 * Whether a voice says every part of it. Voices skip code, tags, emoji and most of
 * a link, so words hidden in those would be sent without him ever hearing them.
 */
const isSayable = (text: string): boolean =>
  /^[\p{Script=Latin}\p{N}\p{M}\s.,!?…;:'"“”‘’()\-–—_/&%+$€£°@#]*$/u.test(text) && !/:\/\/|(?:^|\s)[_/%$€£°@#]+(?=\s|$)/u.test(text);

const quote = (text: string): string => `“${text}”`;
/** A name from outside can't close its own quotes and add words of its own. */
const named = (text: string): string => quote(text.replace(/[“”"]/g, "'"));
const stop = (text: string): string => (/[.!?…]["”']?$/.test(text) ? "" : ".");

/** The question, written here and never by Claude, holding every word that will be used. */
export const readBack = (action: Action): { question: string; detail: string } => {
  switch (action.kind) {
    case "agent.start":
      return {
        question: `Start a new agent in ${action.project}, and tell it: ${quote(action.message)}${stop(action.message)} Yes or no?`,
        detail: `New agent in ${action.project}\n\n${action.message}`,
      };
    case "agent.reply":
      return {
        question: `Tell the agent on ${named(action.title)}: ${quote(action.message)}${stop(action.message)} Yes or no?`,
        detail: `To: ${action.title}\n\n${action.message}`,
      };
    case "agent.answer":
      return {
        question: `The agent on ${named(action.title)} asked: ${named(action.question)}${stop(action.question)} Answer it with: ${quote(action.message)}${stop(action.message)} Yes or no?`,
        detail: `To: ${action.title}\nIt asked: ${action.question}\n\n${action.message}`,
      };
    case "agent.stop":
      return { question: `Stop the agent on ${named(action.title)}? Yes or no?`, detail: `Stop: ${action.title}` };
    case "memory.forget": {
      const texts = action.memories.map((memory) => quote(memory.text)).join(", and ");
      return {
        question: `Delete this memory for good: ${texts}. Yes or no?`,
        detail: `Delete for good:\n${action.memories.map((memory) => `• ${memory.text}`).join("\n")}`,
      };
    }
    case "memory.add":
      return { question: `Remember this: ${quote(action.text)}${stop(action.text)} Yes or no?`, detail: `Remember:\n${action.text}` };
  }
};

/** Words he may repeat after his yes, like "yes, send it". On their own they say nothing. */
const ECHO: Record<Action["kind"], string[]> = {
  "agent.start": ["start it", "start them", "start that", "start one", "do that"],
  "agent.reply": ["tell it", "tell them", "tell it that", "do that"],
  "agent.answer": ["answer it", "tell it", "tell them", "do that"],
  // "Stop" alone stays a no: it is what he says to Benny.
  "agent.stop": ["stop it", "stop that", "stop them", "do that"],
  "memory.forget": ["delete it", "delete that", "delete them", "do that"],
  "memory.add": ["remember it", "remember that", "do that"],
};

export class GateError extends Error {}

export interface GateOptions {
  /** How long he has to answer, once he has heard the question. */
  readonly answerMs: number;
  /** How long each letter of the question takes to say. */
  readonly letterMs: number;
  /** Speech to text must be at least this sure of a spoken yes. */
  readonly minConfidence: number;
  /** Words that began sooner than this after the question opened were about something else. */
  readonly settleMs: number;
}

export class Gate {
  private readonly pending = new Map<string, Pending>();
  private readonly tickets = new WeakMap<Ticket, Action>();

  constructor(private readonly options: GateOptions) {}

  /** Freezes the action and opens a question about it. `onClose` runs exactly once. */
  propose(device: string, action: Action, onClose: (how: Closed) => void): Ask {
    if (this.pending.has(device)) throw new GateError("Another question is already waiting for his answer.");
    const frozen = freeze(structuredClone(action));
    // Hidden characters would make what he hears differ from what is sent.
    if (allStrings(frozen).some((text) => text !== visible(text))) throw new GateError("It has hidden characters in it.");
    if (!isSayable(wordsUsed(frozen) ?? "")) {
      throw new GateError("It has a link, code or symbols that can't be read out, so Josh could not check it. Say it in plain words.");
    }
    const { question, detail } = readBack(frozen);
    if (question.length > MAX_READ_BACK) {
      throw new GateError(`It is too long to read back (${question.length} characters, at most ${MAX_READ_BACK}). Make it shorter.`);
    }
    const openedAt = Date.now();
    // He gets the time to hear it, and then the time to answer it.
    const lasts = this.options.answerMs + Math.ceil(question.length * this.options.letterMs);
    const ask: Ask = { id: randomUUID(), question, detail, openedAt, expiresAt: openedAt + lasts };
    const timer = setTimeout(() => this.close(device, ask.id, "expired"), lasts);
    timer.unref?.();
    this.pending.set(device, { ask, device, action: frozen, timer, onClose });
    log.info("gate.asked", { ask: ask.id, device, action: frozen.kind });
    return ask;
  }

  waiting(device: string): Ask | undefined {
    return this.pending.get(device)?.ask;
  }

  /** A button. It counts only for the question it was drawn for; null means that one is gone. */
  answer(device: string, askId: string, yes: boolean): Ending | null {
    const pending = this.pending.get(device);
    if (pending === undefined || pending.ask.id !== askId) {
      log.warn("gate.stale_answer", { device, ask: askId });
      return null;
    }
    return this.close(device, askId, yes === true ? "yes" : "no");
  }

  /** His own words, from speech or typing. Anything but a clear, timely yes closes it as a no. */
  hear(device: string, heard: Heard): Ending | null {
    const pending = this.pending.get(device);
    if (pending === undefined) return null;
    const verdict =
      heard.startedAt < pending.ask.openedAt + this.options.settleMs || !(heard.confidence >= this.options.minConfidence)
        ? "unclear"
        : readAnswer(heard.text, ECHO[pending.action.kind]);
    return this.close(device, pending.ask.id, verdict);
  }

  /** Ends the question without a yes: he interrupted, or the screen went away. */
  drop(device: string, how: "interrupted" | "gone" | "unclear"): boolean {
    const pending = this.pending.get(device);
    if (pending === undefined) return false;
    this.close(device, pending.ask.id, how);
    return true;
  }

  private close(device: string, askId: string, asked: Closed): Ending {
    const pending = this.pending.get(device);
    if (pending === undefined || pending.ask.id !== askId) return { how: "gone", ticket: null };
    // Removed before anything else runs, so a second yes finds nothing.
    this.pending.delete(device);
    clearTimeout(pending.timer);
    const how: Closed = asked === "yes" && Date.now() >= pending.ask.expiresAt ? "expired" : asked;
    log.info("gate.closed", { ask: askId, device, action: pending.action.kind, how });
    pending.onClose(how);
    if (how !== "yes") return { how, ticket: null };
    // Handed only to whoever brought the yes, and kept nowhere else.
    const ticket = new Ticket(askId, pending.action.kind);
    this.tickets.set(ticket, pending.action);
    return { how, ticket };
  }

  /** Spends a ticket and hands back the frozen action it was made for. */
  redeem<K extends Action["kind"]>(ticket: Ticket, kind: K): Extract<Action, { kind: K }> {
    const action = this.tickets.get(ticket);
    if (action === undefined) throw new GateError("Josh has not said yes to this, or it already ran.");
    this.tickets.delete(ticket);
    if (action.kind !== kind) throw new GateError(`He said yes to ${action.kind}, not ${kind}.`);
    return action as Extract<Action, { kind: K }>;
  }
}
