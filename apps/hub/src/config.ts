import { homedir } from "node:os";
import { join } from "node:path";
import { DEFAULT_HUB_PORT, DEFAULT_VOICE_PORT } from "@benny/protocol";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** Everything that differs between Josh's server, his laptop and a test. */
export interface Config {
  readonly host: string;
  readonly port: number;
  readonly dataDir: string;
  /** Device name to its token. */
  readonly devices: ReadonlyMap<string, string>;
  readonly timezone: string;
  /** Hours when Benny brings up no news by himself, or null for never quiet. */
  readonly quietHours: { readonly from: number; readonly to: number } | null;
  readonly claude: {
    readonly apiKey: string | null;
    readonly baseUrl: string;
    readonly model: string;
    readonly effort: Effort;
  };
  readonly voiceUrl: string;
  readonly music: {
    readonly url: string;
    readonly tokenFile: string;
    /** Joshify's playback session, for the queue, seeking, and music on the Echo itself. */
    readonly sessionUrl: string | null;
  } | null;
  readonly lightsUrl: string | null;
  readonly agents: { readonly url: string; readonly tokenFile: string } | null;
  readonly weather: { readonly url: string; readonly latitude: number; readonly longitude: number } | null;
  readonly waits: Waits;
}

/** Waits in milliseconds, in one place so tests can shrink them. */
export interface Waits {
  readonly hello: number;
  readonly answer: number;
  readonly answerPerLetter: number;
  readonly minYesConfidence: number;
  /** Words that began this soon after a question were not about it. */
  readonly answerSettle: number;
  /** A finished timer rings this long unless he stops it. */
  readonly ring: number;
  /** After this long without a word, a new conversation starts fresh. */
  readonly conversation: number;
  /** Quiet needed before Benny brings up news. */
  readonly newsAfterQuiet: number;
  /** This long without a word gets a "hang on". */
  readonly slowTool: number;
  readonly speak: number;
  readonly transcribe: number;
  readonly musicPoll: number;
  readonly agentsPoll: number;
  /** Between the two copies of an on, off or color command to the bulbs. */
  readonly lightRepeat: number;
  readonly lightReport: number;
  readonly reconnect: number;
  /** Between two steps of a slider on the screen. Bulbs can't follow faster. */
  readonly slider: number;
  /** How long the Echo may be gone before its music pauses. */
  readonly playerGrace: number;
  readonly weather: number;
}

export const DEFAULT_WAITS: Waits = {
  hello: 5_000,
  answer: 25_000,
  answerPerLetter: 75,
  minYesConfidence: 0.6,
  answerSettle: 700,
  ring: 60_000,
  conversation: 15 * 60_000,
  newsAfterQuiet: 8_000,
  slowTool: 3_000,
  speak: 10_000,
  transcribe: 15_000,
  musicPoll: 5_000,
  agentsPoll: 15_000,
  lightRepeat: 400,
  lightReport: 1_500,
  reconnect: 2_000,
  slider: 400,
  playerGrace: 15_000,
  weather: 15 * 60_000,
};

export class ConfigError extends Error {}

type Env = Record<string, string | undefined>;

const EFFORTS: readonly string[] = ["low", "medium", "high", "xhigh", "max"];
const MIN_TOKEN_LENGTH = 24;

const value = (env: Env, name: string): string | null => {
  const text = env[name]?.trim();
  return text ? text : null;
};

const home = (path: string): string => (path.startsWith("~/") ? join(homedir(), path.slice(2)) : path);

const url = (env: Env, name: string, protocols: string[]): string | null => {
  const text = value(env, name);
  if (text === null) return null;
  if (!URL.canParse(text) || !protocols.includes(new URL(text).protocol)) {
    throw new ConfigError(`${name} must be a ${protocols.map((protocol) => `${protocol}//`).join(" or ")} address.`);
  }
  return text;
};

const devices = (env: Env): Map<string, string> => {
  const list = new Map<string, string>();
  for (const pair of (value(env, "BENNY_DEVICES") ?? "").split(",").map((part) => part.trim()).filter(Boolean)) {
    const colon = pair.indexOf(":");
    const name = pair.slice(0, colon).trim();
    const token = pair.slice(colon + 1).trim();
    if (colon < 1 || name === "") throw new ConfigError("BENNY_DEVICES must look like echo:token,kitchen:token.");
    if (token.length < MIN_TOKEN_LENGTH) {
      throw new ConfigError(`The token for ${name} is too short. Make one with: openssl rand -hex 32`);
    }
    list.set(name, token);
  }
  return list;
};

const quietHours = (env: Env): Config["quietHours"] => {
  const text = value(env, "BENNY_QUIET_HOURS") ?? "23-8";
  if (text === "off") return null;
  const match = /^(\d{1,2})-(\d{1,2})$/.exec(text);
  const [from, to] = [Number(match?.[1]), Number(match?.[2])];
  if (match === null || from > 23 || to > 23) throw new ConfigError("BENNY_QUIET_HOURS must look like 23-8, or off.");
  return { from, to };
};

const place = (env: Env): Config["weather"] => {
  const text = value(env, "BENNY_HOME_LOCATION");
  if (text === null) return null;
  const match = /^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(text);
  const [latitude, longitude] = [Number(match?.[1]), Number(match?.[2])];
  if (match === null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) throw new ConfigError("BENNY_HOME_LOCATION must be latitude,longitude, like 52.5,13.4.");
  return { url: "https://api.open-meteo.com", latitude, longitude };
};

export const readConfig = (env: Env): Config => {
  const port = Number(value(env, "BENNY_PORT") ?? DEFAULT_HUB_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new ConfigError("BENNY_PORT must be a port number.");
  const effort = value(env, "BENNY_EFFORT") ?? "low";
  if (!EFFORTS.includes(effort)) throw new ConfigError(`BENNY_EFFORT must be one of ${EFFORTS.join(", ")}.`);
  const timezone = value(env, "BENNY_TIMEZONE") ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
  } catch {
    throw new ConfigError(`BENNY_TIMEZONE is not a time zone: ${timezone}`);
  }
  const musicUrl = url(env, "JOSHIFY_MCP_URL", ["http:", "https:"]);
  const sessionUrl = url(env, "JOSHIFY_SESSION_URL", ["ws:", "wss:"]);
  if (sessionUrl !== null && musicUrl === null) throw new ConfigError("JOSHIFY_SESSION_URL needs JOSHIFY_MCP_URL too.");
  const agentsUrl = url(env, "T3_MCP_URL", ["http:", "https:"]);
  const dataDir = home(value(env, "BENNY_DATA_DIR") ?? "~/.local/share/benny");
  return {
    host: value(env, "BENNY_HOST") ?? "127.0.0.1",
    port,
    dataDir,
    devices: devices(env),
    timezone,
    quietHours: quietHours(env),
    claude: {
      apiKey: value(env, "ANTHROPIC_API_KEY"),
      baseUrl: "https://api.anthropic.com",
      model: value(env, "BENNY_MODEL") ?? "claude-opus-5-6",
      effort: effort as Effort,
    },
    voiceUrl: url(env, "BENNY_VOICE_URL", ["http:", "https:"]) ?? `http://127.0.0.1:${DEFAULT_VOICE_PORT}`,
    music:
      musicUrl === null
        ? null
        : { url: musicUrl, tokenFile: home(value(env, "JOSHIFY_TOKEN_FILE") ?? "~/.local/share/music/agent-token"), sessionUrl },
    lightsUrl: url(env, "LIGHTS_SOCKET_URL", ["ws:", "wss:"]),
    agents:
      agentsUrl === null ? null : { url: agentsUrl, tokenFile: home(value(env, "T3_TOKEN_FILE") ?? join(dataDir, "t3-token.json")) },
    weather: place(env),
    waits: DEFAULT_WAITS,
  };
};
