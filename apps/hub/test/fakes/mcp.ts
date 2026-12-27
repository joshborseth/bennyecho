import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

export interface McpHost {
  readonly url: string;
  /** Forgets every session, as a restarted service does. */
  restart(): void;
  stop(): Promise<void>;
}

/** Serves tools with the official MCP SDK, so the hub's own small client is tested against the real protocol. */
export const hostMcp = (options: {
  readonly register: (server: McpServer) => void;
  readonly isToken: (token: string) => boolean;
  readonly json: boolean;
  readonly other?: (request: Request, origin: string) => Response | Promise<Response> | null;
}): McpHost => {
  const sessions = new Map<string, WebStandardStreamableHTTPServerTransport>();
  const http = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    fetch: async (request) => {
      const { pathname, origin } = new URL(request.url);
      const other = options.other?.(request, origin) ?? null;
      if (other !== null) return other;
      if (pathname !== "/mcp") return new Response("Not found", { status: 404 });
      if (!options.isToken(request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "")) return new Response("Who are you?", { status: 401 });
      const id = request.headers.get("mcp-session-id");
      if (id !== null) return (await sessions.get(id)?.handleRequest(request)) ?? new Response("No such session", { status: 404 });
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: randomUUID,
        enableJsonResponse: options.json,
        onsessioninitialized: (session) => void sessions.set(session, transport),
      });
      const server = new McpServer({ name: "fake", version: "1" });
      options.register(server);
      await server.connect(transport);
      return transport.handleRequest(request);
    },
  });
  return {
    url: `http://127.0.0.1:${http.port}/mcp`,
    restart: () => sessions.clear(),
    stop: () => http.stop(true),
  };
};

export const answer = (data: unknown, isError = false) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data) }],
  ...(isError ? {} : { structuredContent: data as Record<string, unknown> }),
  isError,
});
