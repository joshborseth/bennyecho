import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessage, BetaMessageParam, BetaTool, BetaToolResultBlockParam } from "@anthropic-ai/sdk/resources/beta/messages";
import type { Config } from "./config.ts";
import { log, reason } from "./log.ts";
import { PERSONA } from "./persona.ts";
import type { Tool, ToolAnswer, ToolContext } from "./tools.ts";

export type BrainProblem = "no-key" | "bad-key" | "busy" | "unreachable" | "declined" | "confused";
export class BrainError extends Error {
  constructor(readonly kind: BrainProblem) {
    super(kind);
  }
}

/**
 * One conversation. Messages are only ever added at the end: Claude's thinking is
 * tied to everything before it, and the API refuses a history that was edited.
 */
export class Conversation {
  readonly messages: BetaMessageParam[] = [];
  /** Words that neither Josh nor the hub wrote have been read here. */
  hasOutsideText = false;
  /** Tokens in the last request. */
  size = 0;
}

export interface Hearing {
  /** Streamed words, as Claude writes them. */
  readonly text: (delta: string) => void;
  /** A block of words is complete. */
  readonly pause: () => void;
  /** A tool is taking a while. */
  readonly slow: () => void;
}

const MAX_STEPS = 8;
const MAX_TOKENS = 16_000;
/** With nothing at all from Claude for this long, he is not coming back. */
const STALL_MS = 40_000;
const CONNECT_MS = 20_000;
/** The cache of who Benny is and what he can do lasts an hour after its last use. */
const WARM_MS = 55 * 60_000;
/** Models that can hand a declined request to another model by themselves. */
const HAS_FALLBACK = /^claude-(?:opus-5|fable-5|sonnet-5-[56])/;

export class Brain {
  private readonly client: Anthropic | null;
  private readonly tools: ReadonlyMap<string, Tool>;
  private readonly fixed;
  private usedAt = 0;

  constructor(
    { apiKey, baseUrl, model, effort }: Config["claude"],
    tools: readonly Tool[],
    private readonly slowMs: number,
  ) {
    // Given here, the key is the only sign-in the client uses. It never looks for another one.
    this.client = apiKey === null ? null : new Anthropic({ apiKey, baseURL: baseUrl, timeout: CONNECT_MS, maxRetries: 1 });
    this.tools = new Map(tools.map((tool) => [tool.name, tool]));
    /** The start of every request, byte for byte the same, so Claude reads it from its cache. */
    this.fixed = {
      model,
      output_config: { effort },
      system: [{ type: "text" as const, text: PERSONA, cache_control: { type: "ephemeral" as const, ttl: "1h" as const } }],
      tools: tools.map((tool): BetaTool => ({ name: tool.name, description: tool.description, input_schema: tool.schema as BetaTool["input_schema"] })),
    };
  }

  get hasKey(): boolean {
    return this.client !== null;
  }

  /** Has Claude read the fixed part ahead of time, while Josh is still talking. */
  warm(): void {
    if (this.client === null || Date.now() - this.usedAt < WARM_MS) return;
    this.usedAt = Date.now();
    this.client.beta.messages.create({ ...this.fixed, max_tokens: 0, messages: [{ role: "user", content: "Warm up." }] }).then(
      ({ usage }) => log.info("claude.warm", { wrote: usage.cache_creation_input_tokens, read: usage.cache_read_input_tokens }),
      (error: unknown) => {
        this.usedAt = 0;
        log.warn("claude.not_warm", { error: reason(error) });
      },
    );
  }

  /** Answers one message, using tools as needed. Returns early when interrupted, or when a question went to Josh. */
  async respond(
    conversation: Conversation,
    said: { readonly note: string; readonly words: string },
    context: ToolContext & { readonly isAsking: boolean },
    on: Hearing,
  ): Promise<void> {
    const { signal } = context;
    conversation.messages.push({
      role: "user",
      content: [
        { type: "text", text: `<hub>\n${said.note}\n</hub>` },
        // Only the hub writes hub notes.
        { type: "text", text: said.words.replaceAll("<", "‹") },
      ],
    });
    for (let step = 0; step < MAX_STEPS; step++) {
      const message = await this.ask(conversation, on, signal);
      if (message === null) return;
      const uses = message.content.filter((block) => block.type === "tool_use");
      const isWhole = message.stop_reason === "end_turn" || message.stop_reason === "stop_sequence" || message.stop_reason === "tool_use";
      if (message.stop_reason === "refusal") throw new BrainError("declined");
      if (!isWhole && uses.length > 0) throw new BrainError("confused");
      if (message.content.length > 0) conversation.messages.push({ role: "assistant", content: message.content });
      if (message.stop_reason !== "tool_use") return;

      const slow = setTimeout(on.slow, this.slowMs);
      const results = await Promise.all(
        uses.map(async (use): Promise<BetaToolResultBlockParam> => {
          const answer = await this.use(use.name, use.input, context);
          if (answer.isOutside) conversation.hasOutsideText = true;
          return { type: "tool_result", tool_use_id: use.id, content: answer.text, is_error: answer.isError };
        }),
      ).finally(() => clearTimeout(slow));
      // Kept even after an interruption: every tool call needs its answer in the history.
      conversation.messages.push({ role: "user", content: results });
      if (signal.aborted || context.isAsking) return;
    }
    throw new BrainError("confused");
  }

  private async use(name: string, input: unknown, context: ToolContext): Promise<ToolAnswer> {
    const { signal } = context;
    const cutOff: ToolAnswer = { text: "Josh cut this off before it answered. It may or may not have happened.", isError: true, isOutside: false };
    if (signal.aborted) return { ...cutOff, text: "Josh cut this off before it started." };
    const tool = this.tools.get(name);
    if (tool === undefined) return { text: "There is no such tool.", isError: true, isOutside: false };
    const startedAt = Date.now();
    const answer = await new Promise<ToolAnswer>((resolve) => {
      const stop = () => resolve(cutOff);
      signal.addEventListener("abort", stop, { once: true });
      void tool.run(input, context).then((answer) => {
        signal.removeEventListener("abort", stop);
        resolve(answer);
      });
    });
    log.info("tool.used", { tool: name, ms: Date.now() - startedAt, failed: answer.isError });
    return answer;
  }

  /** One request. Null means Josh interrupted it. */
  private async ask(conversation: Conversation, on: Hearing, signal: AbortSignal): Promise<BetaMessage | null> {
    if (this.client === null) throw new BrainError("no-key");
    if (signal.aborted) return null;
    this.usedAt = Date.now();
    const stream = this.client.beta.messages.stream(
      {
        ...this.fixed,
        max_tokens: MAX_TOKENS,
        messages: conversation.messages,
        cache_control: { type: "ephemeral" },
        ...(HAS_FALLBACK.test(this.fixed.model) ? { fallbacks: "default" as const, betas: ["server-side-fallback-2026-07-01" as const] } : {}),
      },
      { signal },
    );
    let stall = setTimeout(() => stream.abort(), STALL_MS);
    stream.on("streamEvent", () => {
      clearTimeout(stall);
      stall = setTimeout(() => stream.abort(), STALL_MS);
    });
    stream.on("text", (delta) => !signal.aborted && on.text(delta));
    stream.on("contentBlock", (block) => block.type === "text" && !signal.aborted && on.pause());
    try {
      const message = await stream.finalMessage();
      const { usage } = message;
      conversation.size = usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
      log.info("claude.answered", {
        model: message.model,
        stop: message.stop_reason,
        input: usage.input_tokens,
        cached: usage.cache_read_input_tokens,
        output: usage.output_tokens,
      });
      return signal.aborted ? null : message;
    } catch (error) {
      if (signal.aborted) return null;
      log.warn("claude.failed", { error: reason(error) });
      throw new BrainError(problem(error));
    } finally {
      clearTimeout(stall);
    }
  }
}

const problem = (error: unknown): BrainProblem => {
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) return "bad-key";
  if (error instanceof Anthropic.RateLimitError || (error instanceof Anthropic.APIError && error.status === 529)) return "busy";
  if (error instanceof Anthropic.APIConnectionError || error instanceof Anthropic.APIUserAbortError || error instanceof Anthropic.InternalServerError) {
    return "unreachable";
  }
  return "confused";
};
