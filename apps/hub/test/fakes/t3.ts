import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { answer, hostMcp, type McpHost } from "./mcp.ts";

export interface FakeThread {
  threadId: string;
  projectId: string;
  title: string;
  status: string;
  latestRunId: string | null;
  waitingForInput?: boolean;
  updatedAt: string;
  createdAt: string;
  settled: boolean;
  said: string[];
  questions: { requestId: string; questions: { id: string; header: string; question: string; options: { label: string; description: string; value?: string }[]; multiSelect?: boolean; allowCustomAnswer?: boolean }[] }[];
  approvals: number;
  snoozed: boolean;
  relationshipToParent: "subagent" | null;
}

/** T3 Code's /mcp and its OAuth sign-in, with the inputs, answers and refusals of its orchestrator toolkits. */
export class FakeT3 {
  readonly tokens = new Set(["t3-token"]);
  readonly calls: { tool: string; args: Record<string, unknown> }[] = [];
  readonly projects = [
    { id: "p1", title: "bennyecho", workspaceRoot: "/w/bennyecho", archivedAt: null, deletedAt: null },
    { id: "p2", title: "music", workspaceRoot: "/w/music", archivedAt: null, deletedAt: null },
    { id: "p3", title: "old", workspaceRoot: "/w/old", archivedAt: "2026-01-01T00:00:00.000Z", deletedAt: null },
  ];
  readonly threads: FakeThread[] = [];
  /** Does the work, but takes so long to say so that a test can cut the line first. */
  losesAnswer = false;
  readonly host: McpHost;
  private readonly codes = new Map<string, { challenge: string; redirect: string; client: string }>();
  private readonly done = new Map<string, unknown>();

  constructor() {
    this.host = hostMcp({
      json: true,
      isToken: (token) => this.tokens.has(token),
      other: (request, origin) => this.oauth(request, origin),
      register: (server) => {
        const add = (name: string, shape: Record<string, z.ZodType>, run: (args: Record<string, unknown>) => unknown) =>
          server.registerTool(name, { description: name, inputSchema: z.strictObject(shape) }, async (args: Record<string, unknown>) => {
            this.calls.push({ tool: name, args });
            const result = await run(args);
            if (this.losesAnswer && ["t3_thread_launch", "t3_thread_send"].includes(name)) await Bun.sleep(150);
            return answer(result);
          });
        const failure = (code: string, message: string) => ({ _tag: "OrchestratorMcpFailure", code, message });
        const find = (id: unknown) => this.threads.find((thread) => thread.threadId === id);
        const once = (args: Record<string, unknown>, run: () => unknown) => {
          const key = args["clientRequestId"] as string;
          if (!this.done.has(key)) this.done.set(key, run());
          return this.done.get(key);
        };
        add("t3_project_list", { limit: z.number().max(100).optional(), cursor: z.string().optional() }, () => ({ projects: this.projects, nextCursor: null }));
        add(
          "t3_thread_list",
          { allProjects: z.boolean().optional(), projectId: z.string().optional(), settled: z.boolean().optional(), snoozed: z.boolean().optional(), includeSubagents: z.boolean().optional(), limit: z.number().max(100).optional() },
          (args) => {
            if (args["allProjects"] !== true && args["projectId"] === undefined) return failure("invalid_request", "Pass projectId or allProjects.");
            const threads = this.threads
              .filter((thread) => args["settled"] === undefined || thread.settled === args["settled"])
              .filter((thread) => args["snoozed"] === undefined || thread.snoozed === args["snoozed"])
              .filter((thread) => args["includeSubagents"] !== false || thread.relationshipToParent !== "subagent")
              .map(({ said: _said, questions: _questions, approvals: _approvals, ...thread }) => ({ ...thread, link: `t3://thread/${thread.threadId}` }));
            return { projectId: null, currentThreadId: null, threads, nextCursor: null, total: threads.length };
          },
        );
        add("t3_thread_read", { threadId: z.string(), view: z.string().optional(), limit: z.number().optional(), maxCharsPerItem: z.number().optional() }, ({ threadId }) => {
          const thread = find(threadId);
          if (thread === undefined) return failure("not_found", "No such thread.");
          return {
            thread: {
              threadId, title: thread.title, status: thread.status, pendingRequestCount: thread.questions.length + thread.approvals,
              ...(thread.questions.length > 0 ? { pendingQuestionRequestIds: thread.questions.map((question) => question.requestId) } : {}),
            },
            recentRuns: [],
            items: thread.said.map((text, position) => ({ position, type: "assistant_message", text, textTruncated: false })),
          };
        });
        add("t3_thread_launch", { projectId: z.string(), title: z.string(), message: z.string(), clientRequestId: z.string() }, (args) =>
          once(args, () => {
            const thread = this.add({ projectId: args["projectId"] as string, title: args["title"] as string, status: "running", latestRunId: randomUUID() });
            return { threadId: thread.threadId, link: "", projectId: thread.projectId, runId: thread.latestRunId, status: "running" };
          }),
        );
        add("t3_thread_send", { threadId: z.string(), message: z.string(), mode: z.string().optional(), clientRequestId: z.string() }, (args) => {
          const thread = find(args["threadId"]);
          if (thread === undefined) return failure("not_found", "No such thread.");
          if (thread.questions.length > 0) return failure("invalid_state", "The thread waits for an answer. Use t3_pending_request.");
          return once(args, () => {
            thread.status = "running";
            return { threadId: thread.threadId, messageId: randomUUID(), runId: randomUUID(), status: "running", delivery: "started" };
          });
        });
        add("t3_thread_interrupt", { threadId: z.string(), reason: z.string().optional(), clientRequestId: z.string().optional(), stop: z.boolean().optional(), runId: z.string().optional() }, (args) => {
          const thread = find(args["threadId"]);
          if (thread === undefined) return failure("not_found", "No such thread.");
          thread.status = "interrupted";
          thread.waitingForInput = false;
          return { sequence: 2 };
        });
        add(
          "t3_pending_request",
          { action: z.enum(["read", "respond"]), threadId: z.string(), requestId: z.string(), answers: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional() },
          (args) => {
            const thread = find(args["threadId"]);
            const asked = thread?.questions.find((question) => question.requestId === args["requestId"]);
            if (thread === undefined || asked === undefined) return failure("not_found", "No such request.");
            if (args["action"] === "read") return asked;
            thread.questions = thread.questions.filter((question) => question !== asked);
            thread.waitingForInput = false;
            thread.status = "running";
            return { sequence: 1 };
          },
        );
      },
    });
  }

  /** The calls that change something. */
  get writes(): { tool: string; args: Record<string, unknown> }[] {
    return this.calls.filter(({ tool, args }) => ["t3_thread_launch", "t3_thread_send", "t3_thread_interrupt"].includes(tool) || args["action"] === "respond");
  }

  add(thread: Partial<FakeThread>): FakeThread {
    const now = new Date().toISOString();
    const full: FakeThread = {
      threadId: `t-${randomUUID().slice(0, 8)}`, projectId: "p1", title: "A thread", status: "completed", latestRunId: "r1", updatedAt: now,
      createdAt: now, settled: false, said: [], questions: [], approvals: 0, snoozed: false, relationshipToParent: null, ...thread,
    };
    this.threads.push(full);
    return full;
  }

  private oauth(request: Request, origin: string): Response | Promise<Response> | null {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/.well-known/oauth-authorization-server") {
      return Response.json({
        issuer: origin, authorization_endpoint: `${origin}/oauth/mcp/authorize`, token_endpoint: `${origin}/oauth/mcp/token`,
        registration_endpoint: `${origin}/oauth/mcp/register`, code_challenge_methods_supported: ["S256"],
      });
    }
    if (pathname === "/oauth/mcp/register") return Response.json({ client_id: "client-1" }, { status: 201 });
    if (pathname === "/oauth/mcp/authorize") {
      // The page where Josh approves. Here he always does.
      const code = randomUUID();
      const redirect = searchParams.get("redirect_uri") ?? "";
      if (searchParams.get("code_challenge_method") !== "S256") return new Response("needs S256", { status: 400 });
      this.codes.set(code, { challenge: searchParams.get("code_challenge") ?? "", redirect, client: searchParams.get("client_id") ?? "" });
      const back = new URL(redirect);
      back.search = new URLSearchParams({ code, state: searchParams.get("state") ?? "", iss: origin }).toString();
      return Response.redirect(back.href, 302);
    }
    if (pathname === "/oauth/mcp/token") {
      return request.formData().then((form) => {
        const code = this.codes.get(String(form.get("code")));
        this.codes.delete(String(form.get("code")));
        const challenge = createHash("sha256").update(String(form.get("code_verifier"))).digest("base64url");
        if (code === undefined || code.challenge !== challenge || code.redirect !== form.get("redirect_uri") || code.client !== form.get("client_id")) {
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        }
        this.tokens.add("signed-in-token");
        return Response.json({ access_token: "signed-in-token", token_type: "Bearer", expires_in: 2_592_000, scope: "orchestration:read orchestration:operate" });
      });
    }
    return null;
  }
}
