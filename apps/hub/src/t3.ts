import type { AgentCard } from "@benny/protocol";
import { z } from "zod";
import type { Gate, Ticket } from "./gate.ts";
import { type McpClient, ServiceError } from "./mcp.ts";
import { forSpeech, oneLine } from "./text.ts";

const Project = z.object({
  id: z.string(),
  title: z.string(),
  archivedAt: z.string().nullish(),
  deletedAt: z.string().nullish(),
});
const Thread = z.object({
  threadId: z.string(),
  projectId: z.string(),
  title: z.string(),
  status: z.string(),
  latestRunId: z.string().nullable(),
  /** A question or an approval waits. The status alone can't say: "waiting" also means background work. */
  waitingForInput: z.boolean().optional(),
  readOnly: z.boolean().optional(),
  updatedAt: z.string(),
});
const ThreadRead = z.object({
  thread: z.object({
    threadId: z.string(),
    title: z.string(),
    status: z.string(),
    pendingRequestCount: z.number(),
    pendingQuestionRequestIds: z.array(z.string()).optional(),
  }),
  items: z.array(z.object({ position: z.number(), type: z.string(), text: z.string().nullable(), textTruncated: z.boolean().optional() })),
});
const Questions = z.object({
  requestId: z.string(),
  questions: z.array(
    z.object({
      id: z.string(),
      question: z.string(),
      options: z.array(z.object({ label: z.string(), description: z.string().optional(), value: z.string().optional() })),
      multiSelect: z.boolean().optional(),
      allowCustomAnswer: z.boolean().optional(),
    }),
  ),
});

export type T3Project = Pick<z.infer<typeof Project>, "id" | "title">;
export type T3Thread = z.infer<typeof Thread>;
export interface T3Question {
  readonly requestId: string;
  readonly id: string;
  readonly text: string;
  readonly options: readonly { readonly label: string; readonly value: string }[];
  readonly takesOwnWords: boolean;
  readonly takesSeveral: boolean;
}
export interface T3Reading {
  readonly title: string;
  readonly status: AgentCard["status"];
  readonly latest: string | null;
  readonly questions: readonly T3Question[];
  /** Something waits that no agent client may answer: a permission request. */
  readonly needsApproval: boolean;
}

export const cardStatus = (thread: Pick<T3Thread, "status" | "waitingForInput">): AgentCard["status"] => {
  if (thread.waitingForInput === true) return "needs-you";
  if (["preparing", "queued", "starting", "running", "waiting"].includes(thread.status)) return "working";
  return thread.status === "failed" ? "failed" : "done";
};

/** The first sentence of what an agent wrote, for a card or a line of news. */
export const firstSentence = (text: string, max = 140): string => {
  const line = oneLine(forSpeech(text), 1000);
  return oneLine(/^.{8,}?[.!?](?=\s|$)/.exec(line)?.[0] ?? line, max);
};

/**
 * Josh's coding agents. Reading is open. Everything that writes takes a ticket
 * from the gate and sends exactly the action the ticket was made for.
 */
export class T3 {
  constructor(
    private readonly client: McpClient | null,
    private readonly gate: Gate,
  ) {}

  get isSetUp(): boolean {
    return this.client !== null;
  }

  async projects(signal?: AbortSignal): Promise<T3Project[]> {
    const { projects } = z.object({ projects: z.array(Project) }).parse(await this.read("t3_project_list", { limit: 100 }, signal));
    return projects.filter((project) => project.archivedAt == null && project.deletedAt == null).map(({ id, title }) => ({ id, title: oneLine(title) }));
  }

  /** The newest open threads, leaving out ones he settled or snoozed, and agents' own helpers. */
  async threads(signal?: AbortSignal): Promise<T3Thread[]> {
    const { threads } = z
      .object({ threads: z.array(Thread) })
      .parse(await this.read("t3_thread_list", { allProjects: true, settled: false, snoozed: false, includeSubagents: false, limit: 50 }, signal));
    return threads.map((thread) => ({ ...thread, title: oneLine(thread.title) }));
  }

  async thread(threadId: string, signal?: AbortSignal): Promise<T3Reading> {
    const { thread, items } = ThreadRead.parse(
      await this.read("t3_thread_read", { threadId, view: "messages", limit: 10, maxCharsPerItem: 5000 }, signal),
    );
    const latest = items
      .filter((item) => item.type === "assistant_message" && item.text)
      .sort((a, b) => b.position - a.position)[0];
    const requests = thread.pendingQuestionRequestIds ?? [];
    const questions: T3Question[] = [];
    for (const requestId of requests.slice(0, 3)) {
      const asked = Questions.parse(await this.read("t3_pending_request", { action: "read", threadId, requestId }, signal));
      for (const { id, question, options, allowCustomAnswer, multiSelect } of asked.questions) {
        questions.push({
          requestId,
          id,
          text: oneLine(question, 200),
          options: options.map(({ label, value }) => ({ label: oneLine(label, 80), value: value ?? label })),
          takesOwnWords: allowCustomAnswer !== false,
          takesSeveral: multiSelect === true,
        });
      }
    }
    return {
      title: oneLine(thread.title),
      status: cardStatus({ status: thread.status, waitingForInput: thread.pendingRequestCount > 0 }),
      latest: latest?.text ?? null,
      questions,
      needsApproval: thread.pendingRequestCount > requests.length,
    };
  }

  async start(ticket: Ticket): Promise<void> {
    const action = this.gate.redeem(ticket, "agent.start");
    // The workspace, model and permissions are left out, so the project's own settings decide them.
    await this.write(ticket, "t3_thread_launch", { projectId: action.projectId, title: oneLine(action.message, 60), message: action.message });
  }

  async reply(ticket: Ticket): Promise<void> {
    const action = this.gate.redeem(ticket, "agent.reply");
    await this.write(ticket, "t3_thread_send", { threadId: action.threadId, message: action.message, mode: "auto" });
  }

  async answer(ticket: Ticket): Promise<void> {
    const action = this.gate.redeem(ticket, "agent.answer");
    const client = this.connected();
    // The question he heard has to be the one still waiting.
    const asked = (await this.thread(action.threadId)).questions.filter((question) => question.requestId === action.requestId);
    const question = asked[0];
    if (asked.length !== 1 || question?.id !== action.questionId || question.text !== action.question) {
      throw new ServiceError("The agent is not asking that any more.", "refused");
    }
    const value = question.options.find((option) => option.label === action.message)?.value ?? action.message;
    await client.call(
      "t3_pending_request",
      {
        action: "respond",
        threadId: action.threadId,
        requestId: action.requestId,
        answers: { [action.questionId]: question.takesSeveral ? [value] : value },
      },
      { timeoutMs: 20_000 },
    );
  }

  /** Stops the run he was asked about. The thread stays, and can go on later. */
  async stop(ticket: Ticket): Promise<void> {
    const action = this.gate.redeem(ticket, "agent.stop");
    await this.write(ticket, "t3_thread_interrupt", { threadId: action.threadId, reason: "Josh stopped it from the Echo." });
  }

  private connected(): McpClient {
    if (this.client === null) throw new ServiceError("T3 Code isn't set up yet.", "refused");
    return this.client;
  }

  private async read(
    tool: "t3_project_list" | "t3_thread_list" | "t3_thread_read" | "t3_pending_request",
    args: Record<string, unknown> & { action?: "read" },
    signal?: AbortSignal,
  ): Promise<unknown> {
    return this.connected().call(tool, args, signal === undefined ? {} : { signal });
  }

  /** Sent once. The question's id goes along, so T3 Code can drop a copy by itself. */
  private async write(ticket: Ticket, tool: "t3_thread_launch" | "t3_thread_send" | "t3_thread_interrupt", args: Record<string, unknown>): Promise<void> {
    await this.connected().call(tool, { ...args, clientRequestId: `benny-${ticket.ask}` }, { timeoutMs: 30_000 });
  }
}
