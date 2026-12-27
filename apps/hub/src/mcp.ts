import { reason } from "./log.ts";

/**
 * A small MCP client: Streamable HTTP, protocol 2025-06-18, tool calls only.
 * Joshify and T3 Code both speak it. It never lists a server's tools, because a
 * tool description from outside would reach Claude as an instruction.
 */
export class ServiceError extends Error {
  constructor(
    message: string,
    /** `refused`: the service said no. `auth`: it wants a new sign-in. `unreachable`: no usable answer. */
    readonly kind: "refused" | "auth" | "unreachable",
    /** The words are the service's, and may be meant for a program. Without this they are the hub's own, fit to say and show. */
    readonly isTheirs = false,
  ) {
    super(message);
  }
}

const PROTOCOL = "2025-06-18";
const MAX_ANSWER = 4_000_000;

interface RpcAnswer {
  readonly id?: number | string | null;
  readonly result?: unknown;
  readonly error?: { readonly message?: string };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export class McpClient {
  private session: Promise<string | null> | null = null;
  private nextId = 1;

  constructor(
    private readonly options: {
      readonly name: string;
      readonly url: string;
      /** Read for every request, so a replaced token works without a restart. */
      readonly token: () => Promise<string>;
      readonly headers?: Record<string, string>;
    },
  ) {}

  async call(tool: string, args: Record<string, unknown>, { signal, timeoutMs = 10_000 }: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<unknown> {
    const limit = AbortSignal.timeout(timeoutMs);
    const either = signal === undefined ? limit : AbortSignal.any([signal, limit]);
    const send = async () => {
      this.session ??= this.open(either).catch((error: unknown) => {
        this.session = null;
        throw error;
      });
      const session = await this.session;
      return this.post({ id: this.nextId++, method: "tools/call", params: { name: tool, arguments: args } }, session, either);
    };
    let answer = await send();
    if (answer === "no-session") {
      // The service restarted and never saw the call, so sending it again is safe.
      this.session = null;
      answer = await send();
    }
    if (answer === "no-session" || answer === null) throw new ServiceError(`${this.options.name} dropped the connection.`, "unreachable");
    if (answer.error !== undefined) throw new ServiceError(answer.error.message ?? "It refused.", "refused", true);
    return this.unwrap(answer.result);
  }

  private unwrap(result: unknown): unknown {
    if (!isObject(result)) throw new ServiceError(`${this.options.name} gave an answer I can't read.`, "unreachable");
    const texts = (Array.isArray(result["content"]) ? result["content"] : []).flatMap((block: unknown) =>
      isObject(block) && block["type"] === "text" && typeof block["text"] === "string" ? [block["text"]] : [],
    );
    let data = result["structuredContent"];
    if (data === undefined) {
      try {
        data = JSON.parse(texts[0] ?? "null");
      } catch {
        data = texts.join("\n");
      }
    }
    if (result["isError"] === true || (isObject(data) && data["_tag"] === "OrchestratorMcpFailure")) {
      const said = isObject(data) && typeof data["message"] === "string" ? data["message"] : texts.join(" ");
      throw new ServiceError(said || "It refused.", "refused", true);
    }
    return data;
  }

  private async open(signal: AbortSignal): Promise<string | null> {
    let session: string | null = null;
    const answer = await this.post(
      {
        id: this.nextId++,
        method: "initialize",
        params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "benny-hub", version: "1" } },
      },
      null,
      signal,
      (given) => (session = given),
    );
    if (answer === "no-session" || answer === null || answer.error !== undefined) {
      throw new ServiceError(`${this.options.name} would not start a session.`, "unreachable");
    }
    await this.post({ method: "notifications/initialized" }, session, signal);
    return session;
  }

  private async post(
    message: { id?: number; method: string; params?: unknown },
    session: string | null,
    signal: AbortSignal,
    onSession?: (session: string | null) => void,
  ): Promise<RpcAnswer | "no-session" | null> {
    const { name, url, token, headers } = this.options;
    let response: Response;
    try {
      const bearer = await token();
      response = await fetch(url, {
        method: "POST",
        // A redirect would carry the token to another address.
        redirect: "error",
        signal,
        headers: {
          ...headers,
          authorization: `Bearer ${bearer}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(message.method === "initialize" ? {} : { "mcp-protocol-version": PROTOCOL }),
          ...(session === null ? {} : { "mcp-session-id": session }),
        },
        body: JSON.stringify({ jsonrpc: "2.0", ...message }),
      });
      if (response.status === 401 || response.status === 403) {
        this.session = null;
        throw new ServiceError(`${name} wants a new sign-in.`, "auth");
      }
      if (response.status === 404 && session !== null) return "no-session";
      if (!response.ok) throw new ServiceError(`${name} answered with an error (${response.status}).`, "unreachable");
      onSession?.(response.headers.get("mcp-session-id"));
      if (message.id === undefined) {
        await response.body?.cancel();
        return null;
      }
      return response.headers.get("content-type")?.includes("text/event-stream")
        ? await answerInStream(response, message.id)
        : ((await response.json()) as RpcAnswer);
    } catch (error) {
      if (error instanceof ServiceError) throw error;
      throw new ServiceError(`${name} did not answer: ${reason(error)}`, "unreachable");
    }
  }
}

/** The answer may arrive as server-sent events, with other messages before it. */
const answerInStream = async (response: Response, id: number): Promise<RpcAnswer | null> => {
  const decoder = new TextDecoder();
  let buffer = "";
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > MAX_ANSWER) throw new Error("the answer is too large");
    buffer += decoder.decode(chunk, { stream: true }).replaceAll("\r\n", "\n");
    for (let end = buffer.indexOf("\n\n"); end >= 0; end = buffer.indexOf("\n\n")) {
      const data = buffer
        .slice(0, end)
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n");
      buffer = buffer.slice(end + 2);
      if (data === "") continue;
      const message = JSON.parse(data) as RpcAnswer;
      if (message.id === id) return message;
    }
  }
  return null;
};

/** A token kept in a file of its own, never in the environment or a log. */
export const tokenFromFile = (name: string, path: string) => async (): Promise<string> => {
  const file = Bun.file(path);
  if (!(await file.exists())) throw new ServiceError(`${name} has no token yet.`, "auth");
  const token = (await file.text()).trim();
  if (!/^[\x21-\x7e]+$/.test(token)) throw new ServiceError(`The token file for ${name} is not usable.`, "auth");
  return token;
};
