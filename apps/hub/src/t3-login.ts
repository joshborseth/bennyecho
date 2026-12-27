/**
 * Signs the hub in to T3 Code, once every 30 days: bun run t3-login
 *
 * T3 Code's /mcp takes OAuth sign-ins with PKCE. This prints a link for Josh to
 * open and approve, then keeps the token in a file only this user can read.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { readConfig } from "./config.ts";
import { ServiceError } from "./mcp.ts";
import { reason } from "./log.ts";

const Saved = z.object({ accessToken: z.string().min(1), expiresAt: z.number(), url: z.string() });

export const savedT3Token = (url: string, path: string) => async (): Promise<string> => {
  const file = Bun.file(path);
  const saved = (await file.exists()) ? Saved.safeParse(await file.json().catch(() => null)) : null;
  // A token is for the address it was made at, and never goes anywhere else.
  if (!saved?.success || saved.data.url !== url) throw new ServiceError("T3 Code has no sign-in yet.", "auth");
  if (saved.data.expiresAt <= Date.now()) throw new ServiceError("The T3 Code sign-in ran out.", "auth");
  return saved.data.accessToken;
};

const post = async (url: string, body: URLSearchParams | string, type: string): Promise<unknown> => {
  const response = await fetch(url, { method: "POST", redirect: "error", headers: { "content-type": type, accept: "application/json" }, body });
  if (!response.ok) throw new Error(`${new URL(url).pathname} answered ${response.status}`);
  return response.json();
};

export interface LoginSteps {
  /** Shows Josh the link. He either comes back through the local address, or pastes the one he ended at. */
  readonly open: (link: string) => void;
  readonly pasted?: Promise<string>;
}

export const signIn = async (mcpUrl: string, tokenFile: string, steps: LoginSteps): Promise<Date> => {
  const mcp = new URL(mcpUrl);
  const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(mcp.hostname);
  if (mcp.protocol !== "https:" && !isLocal) throw new Error("T3 Code only signs apps in over https or on localhost.");
  const Server = z.object({ issuer: z.string(), authorization_endpoint: z.string(), token_endpoint: z.string(), registration_endpoint: z.string() });
  const found = await fetch(new URL("/.well-known/oauth-authorization-server", mcp), { redirect: "error" });
  if (!found.ok) throw new Error(`T3 Code did not say how to sign in (${found.status}).`);
  const server = Server.parse(await found.json());
  for (const address of [server.issuer, server.authorization_endpoint, server.token_endpoint, server.registration_endpoint]) {
    if (new URL(address).origin !== mcp.origin) throw new Error("T3 Code named a sign-in page on another address.");
  }

  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  let arrived = (_: string) => {};
  const back = new Promise<string>((resolve) => (arrived = resolve));
  const listener = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => {
      if (new URL(request.url).pathname !== "/callback") return new Response("Not found", { status: 404 });
      arrived(request.url);
      return new Response("Benny has it. You can close this page.");
    },
  });
  try {
    const redirectUri = `http://127.0.0.1:${listener.port}/callback`;
    const { client_id: clientId } = z.object({ client_id: z.string() }).parse(
      await post(server.registration_endpoint, JSON.stringify({ client_name: "Benny", redirect_uris: [redirectUri] }), "application/json"),
    );
    const link = new URL(server.authorization_endpoint);
    link.search = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      state,
      resource: mcpUrl,
    }).toString();
    steps.open(link.href);

    const answer = new URL(await Promise.race([back, ...(steps.pasted ? [steps.pasted] : [])])).searchParams;
    if (answer.get("state") !== state) throw new Error("That answer belongs to another sign-in. Start again.");
    if (answer.has("iss") && answer.get("iss") !== server.issuer) throw new Error("That answer came from another server.");
    const code = answer.get("code");
    if (code === null) throw new Error(`T3 Code said no: ${answer.get("error") ?? "no reason given"}`);
    const token = z.object({ access_token: z.string(), expires_in: z.number() }).parse(
      await post(
        server.token_endpoint,
        new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier, resource: mcpUrl }),
        "application/x-www-form-urlencoded",
      ),
    );
    const expiresAt = Date.now() + token.expires_in * 1000;
    mkdirSync(dirname(tokenFile), { recursive: true, mode: 0o700 });
    const fresh = `${tokenFile}.${process.pid}.new`;
    writeFileSync(fresh, JSON.stringify({ accessToken: token.access_token, expiresAt, url: mcpUrl }), { mode: 0o600 });
    renameSync(fresh, tokenFile);
    return new Date(expiresAt);
  } finally {
    // Lets the page he sees finish loading.
    await listener.stop();
  }
};

if (import.meta.main) {
  const { agents } = readConfig(process.env);
  if (agents === null) {
    console.error("Set T3_MCP_URL first. On the server, `t3 mcp url` prints it.");
    process.exit(1);
  }
  const lines = console[Symbol.asyncIterator]();
  try {
    const until = await signIn(agents.url, agents.tokenFile, {
      open: (link) => {
        console.log(`Open this link and choose what Benny may do:\n\n${link}\n`);
        console.log("On another computer, the last page won't load. Copy its address from the browser, paste it here and press Enter.");
      },
      pasted: lines.next().then(({ value }) => String(value).trim()),
    });
    console.log(`Signed in until ${until.toLocaleDateString()}.`);
    process.exit(0);
  } catch (error) {
    console.error(reason(error));
    process.exit(1);
  }
}
