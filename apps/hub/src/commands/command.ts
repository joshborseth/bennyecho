import type { CatSound } from "@benny/protocol";
import { ServiceError } from "../mcp.ts";
import type { Lights } from "../lights.ts";
import type { MusicPlayer } from "../music.ts";
import type { T3 } from "../t3.ts";
import type { Timers } from "../timers.ts";
import type { Weather } from "../weather.ts";
import type { AgentsCommand } from "./agents.ts";
import type { ChatCommand } from "./chat.ts";
import type { ClockCommand } from "./clock.ts";
import type { LightsCommand } from "./lights.ts";
import type { MusicCommand } from "./music.ts";
import type { WeatherCommand } from "./weather.ts";

/** One thing to do, read from what was said. Reading changes nothing. */
export type Command = ClockCommand | LightsCommand | MusicCommand | AgentsCommand | WeatherCommand | ChatCommand;

/** What the commands can reach. */
export interface Home {
  readonly device: string;
  readonly timezone: string;
  readonly timers: Timers;
  readonly music: MusicPlayer;
  readonly lights: Lights;
  readonly t3: T3;
  readonly weather: Weather;
}

export interface Answer {
  readonly say: string;
  readonly sound?: CatSound;
  /** He asked something back. This turns what is said next into a command, or null if it is no answer. */
  readonly hear?: (said: string) => Command | null;
}

/** How a service is called in a sentence. */
export interface Named {
  readonly it: string;
  readonly are: "is" | "are";
}
export const JOSHIFY: Named = { it: "Joshify", are: "is" };
export const THE_LIGHTS: Named = { it: "The lights", are: "are" };
export const T3_CODE: Named = { it: "T3 Code", are: "is" };

/** One plain sentence about why a service didn't do it. */
export const trouble = (error: unknown, { it, are }: Named): string => {
  if (!(error instanceof ServiceError) || error.kind === "unreachable") return `${it} ${are}n't answering right now.`;
  if (error.kind === "auth") return `${it} won't let me in. That needs a look on the server.`;
  return error.isTheirs ? `${it} turned that down.` : error.message;
};
