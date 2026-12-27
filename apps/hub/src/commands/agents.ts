import { agentNames } from "../agents.ts";
import { cardStatus, type T3Thread } from "../t3.ts";
import type { Answer, Home } from "./command.ts";
import { flatten, joined } from "./words.ts";

export type AgentsCommand = { readonly topic: "agents" } & (
  | { readonly do: "status" }
  | { readonly do: "needs" }
  /** How one of them is doing, by words from its title. */
  | { readonly do: "one"; readonly name: string }
  /** Asked to start, tell, answer or stop one. That takes real understanding. */
  | { readonly do: "only-reading" }
);

const topic = "agents" as const;
const THEM = "(?:(?:any(?: one)? of |any |all |all of |one of )?(?:my |the |our )?(?:(?:coding |t3 |t3 code )?agents?|t3|t3 code)|any(?:one|body|thing)|some(?:one|body|thing)|they)";
const NAMED = "(?:my |the |our )?(?:(?:coding |t3 |t3 code )?agents?|t3|t3 code)";
const is = (text: string, form: string): boolean => new RegExp(`^(?:${form})$`).test(text);

export const readAgents = (said: string): AgentsCommand | null => {
  if (
    is(
      said,
      `(?:(?:does|do|did|is|are) )?${THEM} (?:needs?|want|wants|wait|waiting|asking|stuck|blocked)(?: (?:for|on))?(?: (?:me|my help|my answer|my attention|an answer|help))?(?: right now)?|(?:who|what|whats|which|which agents?)(?: is| are)? (?:needs?|waiting(?: for| on)?|wants) (?:me|my attention|my answer|an answer)|do i (?:need|have) to (?:do|answer) anything(?: for (?:them|${NAMED}))?|(?:are there |do i have |is there )?any(?: open)? questions? (?:for me|from ${NAMED})|am i needed`,
    )
  )
    return { topic, do: "needs" };
  if (
    is(
      said,
      `(?:whats|what are|what is|what) ${NAMED} (?:doing|up to|working on|at)|(?:whats|what is) (?:going on|happening|new|up) (?:with|in|on|at) ${NAMED}|(?:hows|how are|how is|how) (?:it going with )?${NAMED}(?: (?:doing|going|getting on|coming along))?|(?:is|are) (?:all )?(?:of )?${NAMED} (?:done|finished|ready|working|running|busy|still working|still running|okay|ok)(?: yet)?|(?:any |whats the )?(?:news|updates?|word)(?: (?:from|on|about) ${NAMED})|(?:check|check on|check in on|show me|list|status of|tell me about) ${NAMED}|(?:whats the )?${NAMED} (?:status|report|update)|(?:how many|which|what) agents(?: are| do i have)?(?: still)?(?: running| working| active)?|did ${NAMED} finish(?: yet)?|${NAMED}`,
    )
  )
    return { topic, do: "status" };
  const one = /^(?:whats|what is|hows|how is) (?:the |my )?(?:agent (?:on|for|called|named|doing) (?:the |my )?(.+?)|(.+?) agent)(?: (?:doing|going|up to|working on))?$/.exec(said) ?? /^is (?:the |my )?()(.+?) agent (?:done|finished|ready|still working|working|running)(?: yet)?$/.exec(said);
  if (one !== null) return { topic, do: "one", name: one[1] || one[2] || "" };
  if (/^(?:start|launch|create|spin up|make|open|get|have|let|tell|ask|answer|reply to|message|write(?: to)?|stop|cancel|kill|interrupt|run|send|give) .*\bagents?\b/.test(said)) return { topic, do: "only-reading" };
  return null;
};

/** Long ago finished is no news. */
const RECENT_MS = 12 * 3600_000;

export const runAgents = async (command: AgentsCommand, { t3 }: Pick<Home, "t3">, signal?: AbortSignal): Promise<Answer> => {
  if (command.do === "only-reading") return { say: "I can only tell you how your agents are doing. You can answer or stop one on the screen." };
  const threads = await t3.threads(signal);
  const of = (status: ReturnType<typeof cardStatus>) => threads.filter((thread) => cardStatus(thread) === status);
  const names = (some: readonly T3Thread[]) => agentNames(some.map((thread) => thread.title));
  const needs = of("needs-you");

  if (command.do === "one") {
    const words = (text: string) => joined(flatten(text)).split(" ");
    const [only, ...others] = threads.filter((thread) => words(command.name).every((word) => words(thread.title).includes(word)));
    if (only === undefined) return { say: `I don't see an agent called ${command.name}.` };
    if (others.length > 0) return { say: `Several fit that: ${names([only, ...others])}.` };
    const state = { "needs-you": "is waiting for you", working: "is still working", done: "is finished", failed: "ran into trouble" }[cardStatus(only)];
    return { say: `${agentNames([only.title])} ${state}.` };
  }

  if (command.do === "needs") {
    const [only, ...others] = needs;
    if (only === undefined) return { say: "No, nothing needs you." };
    if (others.length > 0) return { say: `Yes. ${names(needs)} need you.` };
    const { questions, needsApproval } = await t3.thread(only.threadId, signal);
    const title = agentNames([only.title]);
    if (needsApproval) return { say: `Yes. ${title} waits for your approval in T3 Code.` };
    return { say: questions[0] === undefined ? `Yes. ${title} needs you.` : `Yes. ${title} asks: ${questions[0].text}` };
  }

  const [working, failed] = [of("working"), of("failed")];
  const done = of("done").filter((thread) => thread.latestRunId !== null && Date.now() - Date.parse(thread.updatedAt) < RECENT_MS);
  const lines = [
    needs.length > 0 ? `${names(needs)} ${needs.length === 1 ? "needs" : "need"} you.` : "",
    working.length > 0 ? `${names(working)} ${working.length === 1 ? "is" : "are"} still working.` : "",
    failed.length > 0 ? `${names(failed)} ran into trouble.` : "",
    done.length > 0 ? `${names(done)} ${done.length === 1 ? "is" : "are"} finished.` : "",
  ].filter(Boolean);
  return { say: lines.length === 0 ? "None of your agents is doing anything right now." : lines.join(" ") };
};
