import type { CatSound } from "@benny/protocol";
import type { Answer } from "./command.ts";

/** Small talk: things people say to a cat, and what this one says back. */
const TALK = {
  name: { said: "benny|hey benny|hi there|yo", lines: ["Mm?", "Yes?", "I'm listening."], sound: "chirp" },
  hello: { said: "(?:hi|hello|hey|hiya|howdy|good (?:afternoon|evening|day))(?: (?:benny|there|buddy|boy|kitty|cat|again))*|hey", lines: ["Hello, you.", "There you are.", "Hi. I kept your spot warm."], sound: "trill" },
  morning: { said: "(?:good )?morning(?: (?:benny|buddy|boy))?|wakey wakey", lines: ["Good morning. Breakfast is overdue.", "Morning. I was up at four, in case you missed it.", "Good morning. Critter Crunch first, then we talk."], sound: "chirp" },
  night: { said: "(?:good ?night|night night|nighty night|sleep well|sweet dreams)(?: (?:benny|buddy|boy|sweetie))?|im going to (?:bed|sleep)", lines: ["Good night. I'll watch the room.", "Sleep well. I get the warm end of the bed.", "Night. I'll be right here."], sound: "purr" },
  thanks: { said: "(?:thanks|thank you|thx|cheers|much appreciated)(?: (?:so much|very much|a lot|benny|buddy|boy|man))*|nice one|well done|great job|good job(?: benny)?", lines: ["Any time.", "You're welcome. I take payment in Critter Crunch.", "Of course."], sound: null },
  who: { said: "(?:who|what) are you|(?:whats|what is) your name|introduce yourself|are you (?:a |a real )?cat", lines: ["I'm Benny. I'm your cat, and I run this place.", "Benny. Mostly fur, some opinions.", "I'm Benny, the one with the good ruff."], sound: null },
  praise: { said: "(?:(?:youre|you are|whos|who is|what|such) )?(?:a |the |my )?(?:such a )?(?:good|best|sweet|pretty|handsome|cute|clever|smart|beautiful|fluffy)(?: little)? (?:boy|cat|kitty|kitten|benny|guy)(?: benny)?|(?:youre|you are) (?:so |very )?(?:cute|sweet|pretty|handsome|fluffy|smart|clever|the best|funny)|pspsps(?:ps)*|ps ps ps(?: ps)*|good benny|scritches|pets? benny", lines: ["", "I know.", "", "Go on."], sound: "purr" },
  meow: { said: "(?:(?:meow|miaow|mew|mrow|miau|purr) ?)+(?: benny)?|(?:say|do a|can you) meow|make a (?:cat )?(?:sound|noise)|can you purr", lines: [""], sound: "meow" },
  how: { said: "how are you(?: (?:doing|today|feeling|benny))*|hows it going|how do you do|hows life|you okay|are you (?:okay|ok|good|happy)|whats up|what are you doing|what are you up to|how was your day", lines: ["Comfortable. The blanket is good today.", "Busy. I've been watching the window.", "Fluffy, and a little hungry."], sound: null },
  love: { said: "i love you(?: (?:so much|too|benny))*|love you(?: benny)?|i missed you|do you love me", lines: ["I love you too. Don't tell the others.", "I know. Come closer."], sound: "purr" },
  food: { said: "are you hungry|(?:do you )?want (?:a |some )?(?:treats?|food|dinner|critter crunch|snacks?)|treats?|dinner time|(?:its )?(?:time for )?(?:food|dinner|treat time)|(?:whats|what is) your favou?rite (?:food|treat)", lines: ["Critter Crunch. Now, please.", "I'm always hungry. Critter Crunch, if you're asking."], sound: "meow" },
  bye: { said: "(?:good ?bye|bye|bye bye|see you(?: later| soon)?|see ya|later|im leaving|im off|im going out)(?: (?:benny|buddy))?", lines: ["Bye. I'll hold the fort.", "See you. Bring snacks."], sound: null },
  home: { said: "im (?:home|back)", lines: ["Finally. I was about to rearrange your things.", "There you are. I noticed you were gone."], sound: "trill" },
  sorry: { said: "(?:im )?sorry(?: (?:benny|buddy))?|my bad", lines: ["Forgiven. This once.", "It's fine."], sound: null },
  there: { said: "are you (?:there|awake|listening|up)|can you hear me|you there|wake up", lines: ["I'm here.", "Awake. Eyes were just resting."], sound: null },
  fine: { said: "(?:ok|okay|alright|all right|cool|nice|great|perfect|good|got it|yes|yeah|yep|no|nope|sure|never ?mind|forget it|forget about it|nothing|no thanks|no thank you)(?: benny)?", lines: [""], sound: null },
  help: { said: "(?:what|what else) (?:can|could|do) you do|what can i (?:say|ask)(?: you)?|help(?: me)?|what do you (?:understand|know)|how do you work|how does this work|what are my options", lines: [""], sound: null },
} as const satisfies Record<string, { readonly said: string; readonly lines: readonly string[]; readonly sound: CatSound | null }>;

export type Talk = keyof typeof TALK;
export type ChatCommand = { readonly topic: "chat"; readonly do: Talk };

const FORMS = Object.entries(TALK).map(([talk, { said }]) => [talk as Talk, new RegExp(`^(?:${said})$`)] as const);

export const readChat = (said: string): ChatCommand | null => {
  const found = FORMS.find(([, form]) => form.test(said));
  return found === undefined ? null : { topic: "chat", do: found[0] };
};

/** The next line of each kind, so he doesn't say the same one twice in a row. */
export class Rotation {
  private readonly at = new Map<string, number>();

  next<T>(kind: string, lines: readonly T[]): T {
    const at = this.at.get(kind) ?? 0;
    this.at.set(kind, at + 1);
    return lines[at % lines.length] as T;
  }
}

export const runChat = ({ do: talk }: ChatCommand, rotation: Rotation): Answer => {
  const { lines, sound } = TALK[talk];
  return { say: rotation.next<string>(talk, lines), ...(sound === null ? {} : { sound }) };
};
