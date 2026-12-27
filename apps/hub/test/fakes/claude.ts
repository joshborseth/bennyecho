import { randomUUID } from "node:crypto";

/**
 * Stands in for the Claude API, over real HTTP and through the real SDK. A test
 * writes what Claude does; this checks that every request is one the real API
 * would take, because a history edited behind Claude's back is a 400 there.
 */
export interface Seen {
  /** What Josh said last, or "" when the last message holds tool results. */
  readonly words: string;
  /** The hub's note in front of it. */
  readonly note: string;
  /** Results of the tools Claude just used. */
  readonly results: readonly { readonly text: string; readonly isError: boolean }[];
  /** Everything Claude can read, as one text. */
  readonly everything: string;
}
export type Block = string | { readonly tool: string; readonly input?: unknown };
export interface Answer {
  readonly blocks?: readonly Block[];
  readonly stop?: string;
  /** An HTTP error instead of an answer. */
  readonly status?: number;
  readonly firstTokenMs?: number;
  readonly tokenMs?: number;
  /** Goes silent after this many words, with the connection open. */
  readonly hangAfter?: number;
}
export type Script = (seen: Seen) => Answer | readonly Block[] | string;

interface Message {
  readonly role: "user" | "assistant";
  readonly content: string | readonly Record<string, unknown>[];
}
interface Body {
  readonly model: string;
  readonly max_tokens: number;
  readonly stream?: boolean;
  readonly system: unknown;
  readonly tools: readonly { name: string }[];
  readonly messages: readonly Message[];
  readonly [key: string]: unknown;
}

const json = (status: number, type: string, message: string) => Response.json({ type: "error", error: { type, message } }, { status });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class FakeClaude {
  script: Script = () => "Hello.";
  readonly requests: Body[] = [];
  /** What the real API would have refused. */
  readonly complaints: string[] = [];
  warmups = 0;
  /** Requests he hung up on. */
  dropped = 0;
  private readonly server;
  private fixed: string | null = null;
  private readonly threads = new Map<string, string[]>();

  constructor() {
    this.server = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 0, fetch: (request) => this.answer(request) });
  }

  get url(): string {
    return `http://127.0.0.1:${this.server.port}`;
  }
  async stop(): Promise<void> {
    await this.server.stop(true);
  }

  private complain(message: string): Response {
    this.complaints.push(message);
    return json(400, "invalid_request_error", message);
  }

  private async answer(request: Request): Promise<Response> {
    if (request.headers.get("authorization") !== "Bearer test-key") return json(401, "authentication_error", "invalid key");
    const body = (await request.json()) as Body;
    const wrong = this.check(body);
    if (wrong !== null) return this.complain(wrong);
    if (body.max_tokens === 0) {
      if (body.stream) return this.complain("max_tokens 0 can't stream");
      this.warmups++;
      return Response.json(message(body.model, "max_tokens"));
    }
    this.requests.push(body);
    const written = this.script(seen(body));
    const answer: Answer = typeof written === "string" ? { blocks: [written] } : "length" in written ? { blocks: written } : written;
    if (answer.status !== undefined) return json(answer.status, "api_error", "made to fail");
    return this.stream(request, body.model, answer);
  }

  private check(body: Body): string | null {
    for (const key of ["temperature", "top_p", "top_k", "tool_choice"]) if (key in body) return `${key} is not accepted`;
    const fixed = JSON.stringify([body.model, body.system, body.tools, body["output_config"]]);
    if (this.fixed !== null && this.fixed !== fixed) return "the system prompt or tools changed, so the cache is lost";
    this.fixed = fixed;
    const { messages } = body;
    if (messages.at(-1)?.role !== "user") return "the conversation must end with a user message";
    if (body.max_tokens === 0) return null;

    const lines = messages.map((entry) => JSON.stringify(entry));
    const thread = this.threads.get(lines[0] ?? "") ?? [];
    if (thread.some((line, at) => line !== lines[at])) return "earlier messages were edited";
    this.threads.set(lines[0] ?? "", lines);

    let open: string[] = [];
    for (const { role, content } of messages) {
      const blocks = typeof content === "string" ? [] : content;
      if (role === "assistant") {
        if (open.length > 0) return "tool_use without tool_result";
        if (blocks.length === 0) return "empty assistant message";
        open = blocks.flatMap((block) => (block["type"] === "tool_use" ? [String(block["id"])] : []));
      } else {
        const results = blocks.flatMap((block) => (block["type"] === "tool_result" ? [String(block["tool_use_id"])] : []));
        if (open.some((id) => !results.includes(id))) return "tool_use without tool_result";
        if (results.some((id) => !open.includes(id))) return "tool_result without tool_use";
        if (blocks.some((block) => block["type"] === "text" && block["text"] === "")) return "text must not be empty";
        open = [];
      }
    }
    return null;
  }

  private stream(request: Request, model: string, answer: Answer): Response {
    const { blocks = [], firstTokenMs = 0, tokenMs = 0, hangAfter = Number.POSITIVE_INFINITY } = answer;
    const encoder = new TextEncoder();
    const gone = request.signal;
    const run = async (send: (event: { type: string } & Record<string, unknown>) => void) => {
      send({ type: "message_start", message: message(model, null) });
      if (firstTokenMs > 0) await sleep(firstTokenMs);
      let index = 0;
      let words = 0;
      send({ type: "content_block_start", index, content_block: { type: "thinking", thinking: "", signature: "" } });
      send({ type: "content_block_delta", index, delta: { type: "signature_delta", signature: `sig-${randomUUID()}` } });
      send({ type: "content_block_stop", index });
      for (const block of blocks) {
        index++;
        if (typeof block === "string") {
          send({ type: "content_block_start", index, content_block: { type: "text", text: "" } });
          for (const piece of block.match(/\S+\s*|\s+/g) ?? []) {
            if (words++ >= hangAfter) return new Promise<void>((resolve) => gone.addEventListener("abort", () => resolve()));
            if (gone.aborted) return;
            send({ type: "content_block_delta", index, delta: { type: "text_delta", text: piece } });
            if (tokenMs > 0) await sleep(tokenMs);
          }
        } else {
          send({ type: "content_block_start", index, content_block: { type: "tool_use", id: `toolu_${randomUUID()}`, name: block.tool, input: {} } });
          send({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input ?? {}) } });
        }
        send({ type: "content_block_stop", index });
      }
      const usesTools = blocks.some((block) => typeof block !== "string");
      send({ type: "message_delta", delta: { stop_reason: answer.stop ?? (usesTools ? "tool_use" : "end_turn"), stop_sequence: null }, usage: { output_tokens: 20 } });
      send({ type: "message_stop" });
    };
    const body = new ReadableStream<Uint8Array>({
      start: async (controller) => {
        let isOpen = true;
        gone.addEventListener("abort", () => {
          if (isOpen) this.dropped++;
          isOpen = false;
        });
        await run((event) => {
          if (isOpen) controller.enqueue(encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));
        });
        if (isOpen) {
          isOpen = false;
          controller.close();
        }
      },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  }
}

const message = (model: string, stop: string | null) => ({
  id: `msg_${randomUUID()}`,
  type: "message",
  role: "assistant",
  model,
  content: [],
  stop_reason: stop,
  stop_sequence: null,
  usage: { input_tokens: 50, cache_read_input_tokens: 4000, cache_creation_input_tokens: 0, output_tokens: 0 },
});

const seen = ({ messages }: Body): Seen => {
  const last = messages.at(-1)?.content;
  const blocks = typeof last === "string" ? [{ type: "text", text: last }] : (last ?? []);
  const texts = blocks.flatMap((block) => (block["type"] === "text" ? [String(block["text"])] : []));
  return {
    note: texts.find((text) => text.startsWith("<hub>")) ?? "",
    words: texts.filter((text) => !text.startsWith("<hub>")).join(" "),
    results: blocks.flatMap((block) => (block["type"] === "tool_result" ? [{ text: String(block["content"]), isError: block["is_error"] === true }] : [])),
    everything: JSON.stringify(messages),
  };
};
