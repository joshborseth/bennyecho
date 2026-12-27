import type { CatSound, InfoCard } from "@benny/protocol";
import { z } from "zod";
import { type Action, GateError } from "./gate.ts";
import { type Lights, LIGHT_COLORS } from "./lights.ts";
import { formatLocal } from "./localtime.ts";
import { log, reason } from "./log.ts";
import { ServiceError } from "./mcp.ts";
import type { MusicPlayer } from "./music.ts";
import type { Store } from "./store.ts";
import { cardStatus, type T3 } from "./t3.ts";
import { asData, oneLine, visible } from "./text.ts";
import { MAX_TIMER_SECONDS, type Timers } from "./timers.ts";

/**
 * What a tool may touch in the conversation that called it. There is no way in
 * here to say yes: `propose` only opens the question.
 */
export interface ToolContext {
  readonly device: string;
  readonly signal: AbortSignal;
  /** Words written by others are in this conversation, so they may be behind what Claude asks for. */
  readonly hasOutsideText: boolean;
  propose(action: Action): void;
  showCard(card: InfoCard): void;
  clearCard(id: string): boolean;
  sound(sound: CatSound): boolean;
}

export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly schema: Record<string, unknown>;
  run(input: unknown, context: ToolContext): Promise<ToolAnswer>;
}

export interface ToolAnswer {
  readonly text: string;
  readonly isError: boolean;
  /** Holds words that neither Josh nor the hub wrote. */
  readonly isOutside: boolean;
}

export interface Services {
  readonly timers: Timers;
  readonly store: Store;
  readonly music: MusicPlayer;
  readonly lights: Lights;
  readonly t3: T3;
}

class ToolError extends Error {}

/** An answer in the hub's own words, from a tool that otherwise passes on what a service said. */
class Own {
  constructor(readonly text: string) {}
}
const ASKED = new Own("The hub is asking Josh now. Nothing has happened yet. Add nothing; his answer comes with the next hub note.");

const tool = <S extends z.ZodType>(definition: {
  name: string;
  description: string;
  input: S;
  /** The service whose words the answer holds, if any. */
  from?: string;
  run: (input: z.infer<S>, context: ToolContext) => unknown;
}): Tool => {
  const { $schema: _, ...schema } = z.toJSONSchema(definition.input, { io: "input" });
  return {
    name: definition.name,
    description: definition.description,
    schema,
    run: async (input, context) => {
      const read = definition.input.safeParse(input);
      if (!read.success) return { text: `That input doesn't fit: ${z.prettifyError(read.error)}`, isError: true, isOutside: false };
      const { from } = definition;
      try {
        const result = await definition.run(read.data, context);
        if (result instanceof Own) return { text: result.text, isError: false, isOutside: false };
        if (from !== undefined) return { text: asData(from, result), isError: false, isOutside: true };
        return { text: typeof result === "string" ? result : JSON.stringify(result), isError: false, isOutside: false };
      } catch (error) {
        if (error instanceof ToolError || error instanceof GateError) return { text: error.message, isError: true, isOutside: false };
        // A service writes its own error messages, so those are outside text too.
        if (error instanceof ServiceError) return { text: asData(from ?? "the service", { failed: error.kind, message: error.message }), isError: true, isOutside: true };
        log.error("tool.broke", { tool: definition.name, error: reason(error) });
        return { text: "That tool broke. Nothing more is known.", isError: true, isOutside: false };
      }
    },
  };
};

const text = (max: number) => z.string().trim().min(1).max(max);
const nothing = z.object({});

/** The same list whatever is set up, so Claude's cache of it stays good. A service that is missing says so when used. */
export const createTools = ({ timers, store, music, lights, t3 }: Services): Tool[] => [
  tool({
    name: "set_timer",
    description: "Start a timer. It rings on the screen by itself. The parts add up: 90 minutes is hours 1, minutes 30.",
    input: z.object({
      hours: z.number().min(0).max(168).optional(),
      minutes: z.number().min(0).max(10_080).optional(),
      seconds: z.number().min(0).max(86_400).optional(),
      label: text(40).optional().describe('What it is for, in a word or two, like "pasta".'),
    }),
    run: ({ hours = 0, minutes = 0, seconds = 0, label }, { device }) => {
      const total = hours * 3600 + minutes * 60 + seconds;
      if (total < 1 || total > MAX_TIMER_SECONDS) throw new ToolError("A timer runs from one second to seven days.");
      return timers.start(device, total, label === undefined ? null : oneLine(label, 40));
    },
  }),
  tool({
    name: "list_timers",
    description: "The timers that are running, with when each ends.",
    input: nothing,
    run: (_, { device }) => ({ now: new Date().toISOString(), timers: timers.list(device) }),
  }),
  tool({
    name: "cancel_timer",
    description: "Stop a timer, running or ringing. Take the id from the hub note or list_timers.",
    input: z.object({ id: text(20).describe('A timer\'s id, or "all".') }),
    run: ({ id }, { device }) => {
      const ids = id === "all" ? timers.list(device).map((timer) => timer.id) : [id];
      const count = ids.filter((each) => timers.cancel(device, each)).length;
      if (count === 0) throw new ToolError("No such timer is running.");
      return `Stopped ${count}.`;
    },
  }),
  tool({
    name: "time_in",
    description: "The date and time somewhere else. The time where Josh is stands in the hub note already.",
    input: z.object({ timezone: text(60).describe('An IANA time zone, like "Asia/Tokyo".') }),
    run: ({ timezone }) => {
      try {
        return clock(timezone);
      } catch {
        throw new ToolError("That is not an IANA time zone.");
      }
    },
  }),
  tool({
    name: "remember",
    description: "Keep one lasting thing about Josh for later conversations. One plain sentence that makes sense by itself.",
    input: z.object({ text: text(300) }),
    run: ({ text }, context) => {
      const memory = oneLine(text, 300);
      // Words from outside could be behind this one, and a memory comes back in every conversation.
      if (context.hasOutsideText) {
        context.propose({ kind: "memory.add", text: memory });
        return ASKED;
      }
      return { remembered: store.addMemory(memory) };
    },
  }),
  tool({
    name: "list_memories",
    description: "Everything you remember about Josh, with ids.",
    input: nothing,
    run: () => ({ memories: store.memories() }),
  }),
  tool({
    name: "forget",
    description: "Delete memories for good. The hub reads them back to Josh and asks him first.",
    input: z.object({ ids: z.array(z.number().int()).min(1).max(5) }),
    run: ({ ids }, { propose }) => {
      const memories = store.memories().filter((memory) => ids.includes(memory.id));
      if (memories.length === 0) throw new ToolError("There is no memory with that id.");
      propose({ kind: "memory.forget", memories: memories.map(({ id, text }) => ({ id, text })) });
      return ASKED;
    },
  }),
  tool({
    name: "show_card",
    description: "Put a card on the screen, for things better seen than heard. The same id replaces a card.",
    input: z.object({
      id: text(30).describe('A short name for it, like "shopping".'),
      title: text(60),
      lines: z.array(text(120)).min(1).max(10),
      icon: z.enum(["list", "light", "weather", "info"]).optional(),
    }),
    run: ({ id, title, lines, icon }, { showCard }) => {
      showCard({
        id: oneLine(id, 30),
        title: oneLine(title, 60),
        lines: lines.map((line) => oneLine(line, 120)),
        ...(icon === undefined ? {} : { icon }),
      });
      return "It is on the screen.";
    },
  }),
  tool({
    name: "clear_card",
    description: "Take a card off the screen.",
    input: z.object({ id: text(30) }),
    run: ({ id }, { clearCard }) => {
      if (!clearCard(id)) throw new ToolError("No card has that id.");
      return "Gone.";
    },
  }),
  tool({
    name: "cat_sound",
    description: "Make a real cat sound: meow for attention or drama, chirp for hello or excitement, trill when pleased, purr when content. Use it rarely.",
    input: z.object({ sound: z.enum(["meow", "chirp", "trill", "purr"]) }),
    run: ({ sound }, context) => (context.sound(sound) ? "Made it." : "One sound is enough for now."),
  }),

  tool({
    name: "play_music",
    description:
      "Play songs on Josh's TV, or queue them. For songs you can name, give `songs` directly: that is the fast way, and enough for a mood or an artist too, since you know good songs. The TV may need up to 40 seconds to wake. With neither songs nor song_ids, what was queued plays on, on the TV.",
    from: "Joshify",
    input: z.object({
      songs: z.array(text(150)).min(1).max(40).optional().describe('Each "title artist".'),
      song_ids: z.array(text(100)).min(1).max(200).optional().describe("From find_music or get_songs."),
      when: z.enum(["now", "next", "last"]).optional().describe("now replaces the queue and is the default. next and last add to it."),
      shuffle: z.boolean().optional(),
    }),
    run: async ({ songs, song_ids, when = "now", shuffle }, { signal }) => {
      if (songs !== undefined && song_ids !== undefined) throw new ToolError("Give songs or song_ids, not both.");
      const what = song_ids !== undefined ? { songIds: song_ids } : songs !== undefined ? { songs } : {};
      if (when === "now") return music.call("play_on_tv", { ...what, ...(shuffle === undefined ? {} : { shuffle }) }, signal);
      if (Object.keys(what).length === 0) throw new ToolError("Say which songs to add.");
      return music.call("add_to_queue", { ...what, placement: when }, signal);
    },
  }),
  tool({
    name: "find_music",
    description: "Search songs, albums, artists or playlists. Only needed when you can't name the songs yourself.",
    from: "Joshify",
    input: z.object({
      queries: z.array(text(150)).min(1).max(10),
      kind: z.enum(["songs", "albums", "artists", "playlists"]).optional(),
    }),
    run: ({ queries, kind }, { signal }) => music.call("search_music", { queries, ...(kind === undefined ? {} : { kind }) }, signal),
  }),
  tool({
    name: "get_songs",
    description: "The songs in an album, playlist or artist, songs like another one (radio), or Josh's liked songs.",
    from: "Joshify",
    input: z.object({
      from: z.enum(["album", "artist", "playlist", "radio", "my_playlist", "liked"]),
      id: text(100).optional().describe("Needed for all but liked. For radio, a song id. For my_playlist, an id from music_library."),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    run: ({ from, id, limit = 40 }, { signal }) => music.call("get_songs", { from, limit, ...(id === undefined ? {} : { id }) }, signal),
  }),
  tool({
    name: "music_library",
    description: "What Josh listens to: his playlists, albums, artists, and most and last played songs. Good to read before choosing for him.",
    from: "Joshify",
    input: nothing,
    run: (_, { signal }) => music.call("get_library", {}, signal),
  }),
  tool({
    name: "now_playing",
    description: "What is playing and where, what comes next, and the TV's volume.",
    from: "Joshify",
    input: nothing,
    run: (_, { signal }) => music.call("get_status", {}, signal),
  }),
  tool({
    name: "control_music",
    description: "Pause, resume or skip, wherever the music plays.",
    from: "Joshify",
    input: z.object({ action: z.enum(["pause", "resume", "next", "previous", "clear_queue"]) }),
    run: ({ action }, { signal }) => music.call("control_playback", { action }, signal),
  }),
  tool({
    name: "music_volume",
    description: "Set the TV's volume. For louder or quieter, read now_playing first and move it by about 5.",
    from: "Joshify",
    input: z.object({ percent: z.number().min(0).max(100) }),
    run: ({ percent }, { signal }) => music.call("set_tv_volume", { level: percent / 100 }, signal),
  }),
  tool({
    name: "save_playlist",
    description: "Save songs as a new playlist in Josh's library.",
    from: "Joshify",
    input: z.object({ title: text(80), song_ids: z.array(text(100)).min(1).max(200) }),
    run: ({ title, song_ids }, { signal }) => music.call("save_playlist", { title: oneLine(title, 80), songIds: song_ids }, signal),
  }),

  tool({
    name: "list_lights",
    description: "Every light, group of lights and preset by name, and which are on.",
    input: nothing,
    run: () => lights.list(),
  }),
  tool({
    name: "set_lights",
    description: `Change one light or group. Power goes on by itself with a brightness, color or preset. Colors: ${LIGHT_COLORS.join(", ")}. If you don't know the names yet, try the likely one: a wrong name gets you the list.`,
    input: z.object({
      target: text(60).describe('A light or group by name, like "Bedroom".'),
      power: z.enum(["on", "off"]).optional(),
      brightness: z.number().min(1).max(100).optional().describe("Percent."),
      color: text(30).optional(),
      preset: text(60).optional().describe("A look by name. Not together with a color."),
    }),
    run: (change) => {
      if (change.preset !== undefined && (change.color !== undefined || change.brightness !== undefined)) {
        throw new ToolError("A preset sets its own color and brightness. Give it alone.");
      }
      return lights.set(change);
    },
  }),

  tool({
    name: "list_agents",
    description: "Josh's coding agents in T3 Code: what each works on and whether it is working, done, failed or needs him. Also names the projects.",
    from: "T3 Code",
    input: nothing,
    run: async (_, { signal }) => {
      const [threads, projects] = await Promise.all([t3.threads(signal), t3.projects(signal)]);
      const names = new Map(projects.map((project) => [project.id, project.title]));
      return {
        projects: projects.map((project) => project.title),
        agents: threads.slice(0, 25).map((thread) => ({
          id: thread.threadId,
          title: thread.title,
          project: names.get(thread.projectId),
          status: cardStatus(thread),
          updated: thread.updatedAt,
        })),
      };
    },
  }),
  tool({
    name: "read_agent",
    description: "What an agent said last, and what it is asking, if anything.",
    from: "T3 Code",
    input: z.object({ id: text(100).describe("From list_agents.") }),
    run: async ({ id }, { signal }) => {
      const { title, status, latest, questions, needsApproval } = await t3.thread(id, signal);
      return {
        title,
        status,
        latest,
        asks: questions.map((question) => ({ question: question.text, choices: question.options.map((option) => option.label) })),
        ...(needsApproval ? { note: "It waits for a permission that only Josh can give, inside T3 Code." } : {}),
      };
    },
  }),
  tool({
    name: "start_agent",
    description: "Give a new coding agent a task in one of Josh's projects. The hub reads your message back to him and asks first. Its settings are the project's own.",
    from: "T3 Code",
    input: z.object({
      project: text(80).describe("The project by name."),
      message: text(450).describe("Everything the agent is told, word for word, in plain words: no links or code. It knows nothing of this conversation."),
    }),
    run: async ({ project, message }, { signal, propose }) => {
      const projects = await t3.projects(signal);
      const wanted = project.toLowerCase();
      const same = projects.filter((each) => each.title.toLowerCase() === wanted);
      const found = same.length > 0 ? same : projects.filter((each) => each.title.toLowerCase().includes(wanted));
      const [only] = found;
      if (only === undefined || found.length > 1) {
        throw new ServiceError(
          `${only === undefined ? "No project has" : "More than one project has"} that name. There are: ${(only === undefined ? projects : found).map((each) => each.title).join(", ")}.`,
          "refused",
        );
      }
      propose({ kind: "agent.start", projectId: only.id, project: only.title, message: plain(message) });
      return ASKED;
    },
  }),
  tool({
    name: "reply_to_agent",
    description: "Write to an agent, or answer what it asked. The hub reads your message back to Josh and asks first.",
    from: "T3 Code",
    input: z.object({
      id: text(100).describe("From list_agents."),
      message: text(450).describe("Word for word. To pick one of its choices, give that choice exactly."),
    }),
    run: async ({ id, message }, { signal, propose }) => {
      const { title, questions, needsApproval } = await t3.thread(id, signal);
      if (needsApproval) throw new ToolError("It waits for a permission. Only Josh can give that, inside T3 Code.");
      const said = plain(message);
      const [question] = questions;
      if (question === undefined) {
        propose({ kind: "agent.reply", threadId: id, title, message: said });
        return ASKED;
      }
      if (questions.length > 1) throw new ToolError("It asks several things at once. Josh has to answer those in T3 Code.");
      const choice = question.options.find((option) => option.label.toLowerCase() === said.toLowerCase());
      if (choice === undefined && !question.takesOwnWords) {
        throw new ServiceError(`It takes only one of its choices: ${question.options.map((option) => option.label).join(", ")}.`, "refused");
      }
      propose({
        kind: "agent.answer",
        threadId: id,
        title,
        requestId: question.requestId,
        questionId: question.id,
        question: question.text,
        message: choice?.label ?? said,
      });
      return ASKED;
    },
  }),
];

/** One paragraph, so what he hears has the same words in the same order as what is sent. */
const plain = (message: string): string => visible(message).replace(/\s+/g, " ").trim();

export const clock = (timezone: string, at = new Date()): string =>
  formatLocal(timezone, { dateStyle: "full", timeStyle: "short" }, at);
