import type { AgentCard, AgentReading, AgentsPanel } from "@benny/protocol";
import { listOf } from "./commands/words.ts";
import { log, reason } from "./log.ts";
import { ServiceError } from "./mcp.ts";
import { cardStatus, firstSentence, type T3, type T3Thread } from "./t3.ts";
import { forSpeech } from "./text.ts";

export interface News {
  readonly title: string;
  readonly status: "done" | "failed" | "needs-you";
  readonly at: number;
}

const MAX_CARDS = 12;
const DONE_FOR = 12 * 3600_000;
const ORDER: Record<AgentCard["status"], number> = { "needs-you": 0, failed: 1, working: 2, done: 3 };

/** Follows Josh's agents while someone is watching, and says what changed. */
export class AgentWatcher {
  cards: AgentCard[] = [];
  private known: Map<string, { status: AgentCard["status"]; run: string | null }> | null = null;
  private readonly summaries = new Map<string, string>();
  private projects = new Map<string, string>();
  private watching = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private isSignedOut = false;
  private trouble: ServiceError | null = null;
  /** Someone looks at the agents, so the last line of a working one matters too. */
  private isClose = false;
  private looking: Promise<void> = Promise.resolve();

  constructor(
    private readonly t3: T3,
    private readonly pollMs: number,
    private readonly on: { cards: (cards: AgentCard[]) => void; news: (news: News[]) => void; signedOut: () => void; panel: () => void },
  ) {}

  watch(on: boolean): void {
    if (on === this.watching || !this.t3.isSetUp) return;
    this.watching = on;
    if (on) void this.loop();
    else if (this.timer !== null) clearTimeout(this.timer);
  }

  private async loop(): Promise<void> {
    await this.look();
    if (!this.watching) return;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.loop(), this.pollMs);
  }

  /** While an agents panel is open: also reads what the working ones said last. */
  watchClosely(on: boolean): void {
    if (on === this.isClose) return;
    this.isClose = on;
    if (on && this.watching) void this.look();
  }

  panel(): AgentsPanel {
    const { trouble } = this;
    return {
      ...(!this.t3.isSetUp
        ? { connection: "not-connected" as const, message: "T3 Code isn't connected yet." }
        : trouble === null
          ? { connection: "connected" as const }
          : trouble.kind === "auth"
            ? { connection: "signed-out" as const, message: "T3 Code wants a new sign-in on the server." }
            : { connection: "unreachable" as const, message: "T3 Code isn't answering right now." }),
      agents: this.cards,
    };
  }

  /** One agent, to read on the screen. */
  async read(threadId: string, signal?: AbortSignal): Promise<AgentReading> {
    const { title, status, latest, questions, needsApproval } = await this.t3.thread(threadId, signal);
    const project = this.cards.find((card) => card.id === threadId)?.project;
    const onlyInT3 = needsApproval
      ? "It waits for a permission. That can only be given in T3 Code."
      : questions.length > 1
        ? "It asks several things at once. Those can only be answered in T3 Code."
        : undefined;
    return {
      id: threadId,
      title,
      ...(project === undefined ? {} : { project }),
      status,
      text: plainText(latest ?? ""),
      questions: questions.map((question) => ({ text: question.text, choices: question.options.map((option) => option.label), ownWords: question.takesOwnWords })),
      ...(onlyInT3 === undefined ? {} : { onlyInT3 }),
    };
  }

  get projectNames(): string[] {
    return [...this.projects.values()];
  }

  /** One look at every thread. Also called right after Josh starts or answers one. */
  look(): Promise<void> {
    // One at a time. An older look that lands last would bring back old states as news.
    this.looking = this.looking.then(() => this.lookOnce());
    return this.looking;
  }

  private async lookOnce(): Promise<void> {
    try {
      const threads = await this.t3.threads();
      if (threads.some((thread) => !this.projects.has(thread.projectId))) {
        this.projects = new Map((await this.t3.projects()).map((project) => [project.id, project.title]));
      }
      await this.update(threads);
      this.isSignedOut = false;
      this.becomes(null);
    } catch (error) {
      log.warn("agents.unreachable", { error: reason(error) });
      this.becomes(error instanceof ServiceError ? error : new ServiceError("T3 Code gave an answer the hub can't read.", "unreachable"));
      if (error instanceof ServiceError && error.kind === "auth" && !this.isSignedOut) {
        this.isSignedOut = true;
        this.on.signedOut();
      }
    }
  }

  private becomes(trouble: ServiceError | null): void {
    const isSame = this.trouble?.kind === trouble?.kind;
    this.trouble = trouble;
    if (!isSame) this.on.panel();
  }

  private async update(threads: T3Thread[]): Promise<void> {
    const before = this.known;
    const now = new Map(threads.map((thread) => [thread.threadId, { status: cardStatus(thread), run: thread.latestRunId }]));
    const news: News[] = [];
    for (const thread of threads) {
      const status = cardStatus(thread);
      const last = before?.get(thread.threadId);
      // A run can start and end between two looks, so a new run that ended is news too.
      const isNew = last === undefined ? thread.latestRunId !== null : last.status !== status || last.run !== thread.latestRunId;
      if (!isNew) continue;
      this.summaries.delete(thread.threadId);
      // Stopping an agent is Josh's own doing, and he knows about it.
      const wasStopped = ["interrupted", "cancelled", "rolled_back", "idle"].includes(thread.status);
      if (before !== null && status !== "working" && !wasStopped) news.push({ title: thread.title, status, at: Date.now() });
    }
    this.known = now;

    const shown = threads
      .filter((thread) => cardStatus(thread) !== "done" || (thread.latestRunId !== null && Date.now() - Date.parse(thread.updatedAt) < DONE_FOR))
      .sort((a, b) => ORDER[cardStatus(a)] - ORDER[cardStatus(b)] || b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, MAX_CARDS);
    const cards = await Promise.all(
      shown.map(async (thread): Promise<AgentCard> => {
        const project = this.projects.get(thread.projectId);
        const summary = await this.summary(thread);
        return {
          id: thread.threadId,
          title: thread.title,
          ...(project === undefined ? {} : { project }),
          status: cardStatus(thread),
          ...(summary === undefined ? {} : { summary }),
          updatedAt: thread.updatedAt,
        };
      }),
    );
    if (JSON.stringify(cards) !== JSON.stringify(this.cards)) {
      this.cards = cards;
      this.on.cards(cards);
      this.on.panel();
    }
    if (news.length > 0) this.on.news(news);
  }

  private async summary(thread: T3Thread): Promise<string | undefined> {
    const isWorking = cardStatus(thread) === "working";
    if (isWorking && !this.isClose) return undefined;
    // What a working one says changes with every look.
    const known = isWorking ? undefined : this.summaries.get(thread.threadId);
    if (known !== undefined) return known || undefined;
    try {
      const { latest, questions, needsApproval } = await this.t3.thread(thread.threadId);
      const said = needsApproval ? "Waiting for your approval in T3 Code." : (questions[0]?.text ?? firstSentence(latest ?? ""));
      if (!isWorking) this.summaries.set(thread.threadId, said);
      return said || undefined;
    } catch {
      return undefined;
    }
  }
}

/** What an agent wrote, readable on a screen: paragraphs and list items on lines of their own, without markdown. */
const plainText = (text: string): string =>
  text
    .split("\n")
    .map((line) => forSpeech(line))
    .filter((line, at, lines) => line !== "" || (at > 0 && lines[at - 1] !== ""))
    .join("\n")
    .trim()
    .slice(0, 5000);

/** Names of agents in one breath. */
export const agentNames = (titles: readonly string[]): string => {
  const names = titles.slice(0, 3).map((title) => title.replace(/[.!?…]+$/, ""));
  if (titles.length > 3) names.push(`${titles.length - 3} more`);
  return listOf(names);
};

/** News in one short breath. Only names and what happened, never the agent's own words. */
export const newsLine = (news: readonly News[]): string => {
  const latest = [...new Map(news.map((item) => [item.title, item])).values()];
  const list = (items: News[]) => agentNames(items.map((item) => item.title));
  const of = (status: News["status"]) => latest.filter((item) => item.status === status);
  const [needs, done, failed] = [of("needs-you"), of("done"), of("failed")];
  return [
    needs.length > 0 ? `Josh, ${list(needs)} ${needs.length === 1 ? "needs" : "need"} you.` : "",
    done.length > 0 ? `${list(done)} ${done.length === 1 ? "is" : "are"} finished.` : "",
    failed.length > 0 ? `${list(failed)} ran into trouble.` : "",
  ]
    .filter(Boolean)
    .join(" ");
};
