import type { MusicOutput } from "@benny/protocol";
import { type Collection, type MusicPlayer, type MusicRef, type Song, whyNotPlaying } from "../music.ts";
import { ServiceError } from "../mcp.ts";
import { readAnswer } from "../yesno.ts";
import type { Answer, Home } from "./command.ts";
import { bareWords, flatten, howMuch, joined, LENGTH, NUMBER, numberOf, offBy, withLevels } from "./words.ts";

/** What to play, as he said it. */
export type Wanted =
  | { readonly kind: "any" | "song" | "album" | "artist" | "playlist" | "mood"; readonly name: string; /** The same without a last "for me" or "now", which can belong to a title. */ readonly or?: string }
  | { readonly kind: "liked" }
  /** "Play some music". */
  | { readonly kind: "anything" };
interface How {
  readonly on?: MusicOutput["id"];
  readonly shuffle: boolean;
}

export type MusicCommand = { readonly topic: "music" } & (
  | ({ readonly do: "play"; readonly what: Wanted } & How)
  /** One that was found, after he said yes to it. */
  | ({ readonly do: "item"; readonly item: Item } & How)
  | { readonly do: "control"; readonly action: "pause" | "resume" | "next" | "previous" }
  | { readonly do: "restart" }
  /** "Stop", and nothing more. */
  | { readonly do: "stop" }
  | { readonly do: "now" }
  | { readonly do: "coming" }
  | { readonly do: "volume"; readonly to?: number; readonly by?: number }
  | { readonly do: "move"; readonly to: MusicOutput["id"]; readonly plays: boolean }
  /** "For an hour". */
  | { readonly do: "not-later" }
);
interface Item {
  readonly ref: MusicRef;
  /** "Harvest Moon by Neil Young" */
  readonly name: string;
}

const topic = "music" as const;
const THE = "(?:the |this |that |my )?";
const MUSIC = "(?:music|songs?|tracks?|tunes?|playback|playlist|album|radio)";
const IT = `(?:it|this|that|${THE}(?:${MUSIC}|sound))`;
const LOUD = `(?:it|that|this|${THE}(?:${MUSIC}|volume|sound|speaker|echo|tv))`;
const TV = "(?:the |my )?(?:living room )?(?:tv|television|telly|t v)";
const ECHO = "(?:(?:the |my |this )?(?:echo(?: show)?|speaker|screen|device)|here|you)";
const is = (text: string, form: string): boolean => new RegExp(`^(?:${form})$`).test(text);

const readVolume = (said: string): MusicCommand | null => {
  const text = withLevels(said);
  const to =
    new RegExp(`^(?:(?:set|turn|put|change|make|bring|crank) )?(?:the |my )?(?:(?:music|tv|echo) )?(?:volume|sound|music)(?: (?:up|down))?(?: (?:to|at|on))? (${NUMBER})(?: percent)?$`).exec(text)?.[1] ??
    new RegExp(`^(?:turn|crank|bring) (?:up|down) ${LOUD} (?:to|at) (${NUMBER})(?: percent)?$`).exec(text)?.[1];
  if (to !== undefined) return { topic, do: "volume", to: numberOf(to) ?? 0 };
  if (said === "half volume") return { topic, do: "volume", to: 50 };
  if (is(said, "(?:full|max|maximum) volume")) return { topic, do: "volume", to: 100 };
  const by = new RegExp(` by (${NUMBER})(?: percent)?$`).exec(said);
  const { text: plain, size } = howMuch(by === null ? said : said.slice(0, by.index));
  const amount = by === null ? (size === "small" ? 5 : size === "big" ? 25 : 10) : (numberOf(by[1] ?? "") ?? 0);
  const step = (way: string): string => `(?:turn|crank|bring|put) (?:${LOUD} ${way}|${way} ${LOUD})|(?:the )?(?:volume|sound|music) ${way}`;
  if (is(plain, `${step("up")}|(?:make |play )?(?:${LOUD} )?louder|(?:raise|increase|pump up|boost) ${LOUD}|(?:its |thats |the music is )?too quiet`)) return { topic, do: "volume", by: amount };
  if (is(plain, `${step("down")}|(?:make |play )?(?:${LOUD} )?(?:quieter|softer|less loud)|(?:lower|decrease|reduce) ${LOUD}|(?:its |thats |the music is )?too loud`)) return { topic, do: "volume", by: -amount };
  return null;
};

const ANYTHING = "(?:some |a |any |a bit of |the |my )?(?:music|musics|songs?|tunes?|tracks?|something|anything|whatever|something nice|something good|radio)|whatever you (?:like|want)";
const LIKED = "(?:some of )?(?:my )?(?:liked|favou?rite|loved|saved) (?:songs?|music|tracks?|tunes)|(?:the )?(?:songs?|music) i (?:like|liked|love)|my (?:likes|favou?rites|library|songs|music)|liked songs playlist|my liked songs playlist";

const readPlay = (said: string): MusicCommand | null => {
  const verb = /^(shuffle|play|listen to|hear|start playing|throw on|put on|queue up) /.exec(said)?.[1] ?? (/^put (?:(?:some|a little|my) .+|.+ (?:music|playlist|album|song)) on$/.test(said) ? "put" : null);
  if (verb === null) return null;
  let rest = said.slice(verb.length + 1);
  if (verb === "put") rest = rest.replace(/ on$/, "");
  if (verb === "put on" && /\b(?:lights?|lamps?)\b/.test(rest)) return null;
  if (verb !== "play" && verb !== "shuffle" && /^(?:it|this|that)$/.test(rest)) return null;
  let shuffle = verb === "shuffle";
  let on: MusicOutput["id"] | undefined;
  // Either can come last: "on shuffle on the TV", "on the TV on shuffle".
  for (let before = ""; before !== rest; ) {
    before = rest;
    rest = rest.replace(/ (?:on shuffle|shuffled|in shuffle mode|in random order|in any order)$/, () => ((shuffle = true), ""));
    rest = rest.replace(new RegExp(` (?:on|in|to|through|over) ${TV}$`), () => ((on = "tv"), ""));
    rest = rest.replace(new RegExp(` (?:(?:on|in|through|from|over) ${ECHO}|right here)$`), () => ((on = "echo"), ""));
  }
  if (is(rest.replace(/ here$/, ""), `${ANYTHING}|${LIKED}`)) rest = rest.replace(/ here$/, () => ((on = "echo"), ""));
  if (new RegExp(` (?:for|in|after) ${LENGTH}$`).test(rest)) return { topic, do: "not-later" };
  const play = (what: Wanted): MusicCommand => ({ topic, do: "play", what, shuffle, ...(on === undefined ? {} : { on }) });
  if (is(rest, `${ANYTHING}|it|this|that`)) return play({ kind: "anything" });
  if (is(rest, LIKED)) return play({ kind: "liked" });
  const take = (kind: "song" | "album" | "artist" | "playlist" | "mood", ...forms: string[]): MusicCommand | null => {
    const name = forms.map((form) => new RegExp(`^(?:${form})$`).exec(rest)?.[1]).find((each) => each !== undefined);
    return name === undefined ? null : play({ kind, name });
  };
  const CALLED = "(?: (?:called|named|titled))?";
  return (
    take("playlist", `(?:the |my |a )?playlists?${CALLED} (.+)`, "(?:the |my |a )?(.+) playlist") ??
    take("artist", `(?:something|anything|some songs?|some music|songs|music|a song|a track|some tracks|some stuff|some|the best) (?:by|from) (.+)`, `(?:the )?(?:artist|band|singer|group)${CALLED} (.+)`, "an album (?:by|from) (.+)") ??
    take("song", `(?:the |a |that )?(?:song|track|tune|single)${CALLED} (.+)`, "the (.+) song") ??
    take("album", `(?:the |an )?(?:album|record|ep|soundtrack)${CALLED} (.+)`, "(?:the )?(.+) album") ??
    take("mood", "some (.+?)(?: music| songs| tunes)?", "(?:a little|a bit of) (.+?)(?: music)?", "(.+) (?:music|tunes|songs|hits|classics)", "music (?:for|to) (.+)", "something (.+)") ??
    play({ kind: "any", name: rest })
  );
};

export const readMusic = (said: string): MusicCommand | null => {
  const control = (action: "pause" | "resume" | "next" | "previous"): MusicCommand => ({ topic, do: "control", action });
  const volume = readVolume(said);
  if (volume !== null) return volume;
  if (is(said, "(?:some )?music")) return { topic, do: "play", what: { kind: "anything" }, shuffle: false };
  if (is(said, "stop|stop it|stop that|shut up|be quiet|quiet|silence|shush|shh+|hush|enough|thats enough")) return { topic, do: "stop" };
  if (is(said, `(?:pause|hold|freeze|mute)(?: ${LOUD})?|(?:stop|end|kill|cut|shut off|turn off|switch off|quit)(?: playing)? ${THE}${MUSIC}|stop playing(?: ${IT})?|(?:turn|switch|shut) ${THE}${MUSIC} off|${THE}music off|no more music`)) return control("pause");
  if (is(said, `(?:resume|unpause|un pause|continue|keep playing|carry on|keep going|go on|start again)(?: (?:playing|with))?(?: ${IT})?|(?:turn|switch) (?:on ${THE}${MUSIC}|${THE}${MUSIC}(?: back)? on)|${THE}music on|start ${THE}music|play|play (?:on|more)|(?:play|start) (?:${IT} )?(?:back up|where (?:i|we) left off)`)) return control("resume");
  if (is(said, `(?:(?:play|go to|skip to|give me|put on) )?(?:the )?(?:next|another|a different)(?: (?:one|songs?|tracks?|tunes?))?(?: up)?|(?:play )?something (?:else|different)|skip(?: (?:it|this|that|ahead|forward|this one|that one|to the next(?: one)?|${THE}(?:song|track|tune)))?|(?:change|not) (?:the|this)(?: (?:song|one))?|i (?:dont|do not) like (?:it|this|that)(?: (?:song|one))?`)) return control("next");
  if (is(said, "(?:(?:play|go to|go back to|go back|back to) )?(?:the )?(?:previous|last)(?: (?:one|song|track))(?: again)?|previous|(?:go |skip )?back(?: (?:a|one) (?:song|track))?")) return control("previous");
  if (is(said, `(?:play|start) ${IT}(?: over)?(?: again| from the (?:start|beginning|top)| over)|(?:start|play) (?:over|from the (?:start|beginning))|restart(?: ${IT})?|replay(?: ${IT})?|again|one more time`)) return { topic, do: "restart" };
  if (
    is(
      said,
      `(?:whats|what is)(?: (?:playing|on|this|that))?(?: (?:playing|song|track|music|on the (?:tv|echo)))?(?: called)?|(?:whats|what is) (?:the |this |that )?(?:name of (?:this|that|the) (?:song|track|artist|band)|song(?: called| playing)?|current song)|what (?:song|track|music|tune|album)(?: is)?(?: (?:this|that|it|playing|on))?(?: playing)?|(?:whos|who is|who) (?:this|that|singing|playing|sings (?:this|that|it)|sings this song|the (?:artist|singer))(?: (?:by|singing|song|playing))?|what (?:am i|are we) (?:listening to|hearing)|(?:is|do you know) (?:this song|the name of this song)|name (?:this|that) (?:song|tune)`,
    )
  )
    return { topic, do: "now" };
  if (is(said, "(?:whats|what is|what song is|whats coming|what comes)(?: playing| coming)?(?: up)? (?:next|after this)|whats up next|(?:whats|what is) (?:in|on) (?:the|my) queue")) return { topic, do: "coming" };
  const move = new RegExp(`^(play|put|move|send|switch|transfer|bring|continue|keep playing)(?: (?:it|this|that|${THE}${MUSIC})(?: playing)?)?(?: back| over)? (?:(?:on|onto|to|through|in|over to|over) (?:(${TV})|${ECHO})|here)$`).exec(said);
  if (move !== null) return { topic, do: "move", to: move[2] === undefined ? "echo" : "tv", plays: /play|continue/.test(move[1] ?? "") };
  return readPlay(said);
};

// FINDING WHAT HE MEANT

/** A title without the parts nobody says: "(feat. …)", "[Official Video]", "- Remastered 2011". */
const bareTitle = (title: string): string => title.replace(/\s*[([][^)\]]*[)\]]/g, "").replace(/\s+[-–|]\s.*$/, "").trim() || title;
const titlesOf = (title: string): string[] => [title, title.replace(/\s*[([][^)\]]*[)\]]/g, ""), bareTitle(title)];
/** 0 when it is that title, more for a slip of the recogniser, null for another one. */
const offTitle = (name: string, title: string): number | null => {
  const offs = titlesOf(title).flatMap((each) => offBy(name, each) ?? []);
  return offs.length === 0 ? null : Math.min(...offs);
};
const isArtist = (name: string, artists: string): boolean => [artists, ...artists.split(/,| & | and | x | feat\.? /i)].some((each) => offBy(name, each) !== null);
/** "Harvest Moon Neil Young": all of the title, and beyond that only the artist. */
const holdsBoth = (name: string, { title, artists }: Song): boolean => {
  const words = (text: string) => joined(flatten(text)).split(" ");
  const [said, own, by] = [words(name), words(bareTitle(title)), words(artists)];
  return own.every((word) => said.includes(word)) && said.every((word) => own.includes(word) || by.includes(word));
};

const songNamed = (song: Song): Item => ({ ref: { kind: "song", id: song.songId }, name: `${bareTitle(song.title)} by ${song.artists}` });
/** "Neil Young · Album · 1992" */
const artistOf = (album: Collection): string => album.detail.split("·")[0]?.trim() ?? "";
const albumNamed = (album: Collection): Item => ({ ref: { kind: "album", id: album.id }, name: `the album ${bareTitle(album.title)}${artistOf(album) === "" ? "" : ` by ${artistOf(album)}`}` });
const artistNamed = ({ id, title }: Collection): Item => ({ ref: { kind: "artist", id }, name: title });
const publicNamed = ({ id, title }: Collection): Item => ({ ref: { kind: "playlist", id }, name: `the playlist ${title}` });
const mineNamed = ({ id, title }: { id: string; title: string }): Item => ({ ref: { kind: "my-playlist", id }, name: `your playlist ${title}` });

type Found = { readonly item: Item } | { readonly maybe: Item } | { readonly either: readonly [Item, Item] } | null;

/** The one with the title said, by the artist said if one was. The first is what Joshify finds most likely. */
const pick = <T>(name: string, things: readonly T[], titleOf: (thing: T) => string, artistsOf: (thing: T) => string, most = Number.POSITIVE_INFINITY): T | undefined => {
  const fits = (title: string, artist: string | null) =>
    things.find((thing) => {
      const off = offTitle(title, titleOf(thing));
      return off !== null && off <= most && (artist === null || isArtist(artist, artistsOf(thing)));
    });
  const by = name.lastIndexOf(" by ");
  // "Stand by me" is a title of its own, and tried first.
  return fits(name, null) ?? (by > 0 ? fits(name.slice(0, by), name.slice(by + 4)) : undefined);
};

const lookFor = async (what: Extract<Wanted, { name: string }>, music: MusicPlayer, signal: AbortSignal | undefined): Promise<Found> => {
  const { kind, name } = what;
  const names = [...new Set([name, what.or ?? name])];
  const search = (of: "songs" | "albums" | "artists" | "playlists", limit = 5) => music.search(of, name, limit, signal);
  const first = <T>(found: (name: string) => T | undefined): T | undefined => names.map(found).find((each) => each !== undefined);
  const song = (songs: readonly Song[], most?: number) => first((each) => pick(each, songs, (one) => one.title, (one) => one.artists, most));
  const album = (albums: readonly Collection[], most?: number) => first((each) => pick(each, albums, (one) => one.title, artistOf, most));
  const titled = <T extends { title: string }>(things: readonly T[], most?: number) => first((each) => pick(each, things, (one) => one.title, () => "", most));
  const sure = (item: Item | undefined): Found => (item === undefined ? null : { item });
  const maybe = (item: Item | undefined): Found => (item === undefined ? null : { maybe: item });
  const via = <T>(thing: T | undefined, named: (thing: T) => Item): Item | undefined => (thing === undefined ? undefined : named(thing));

  switch (kind) {
    case "song": {
      const { songs } = await search("songs");
      return sure(via(song(songs, 0) ?? songs.slice(0, 1).find((one) => names.some((each) => holdsBoth(each, one))) ?? song(songs), songNamed)) ?? maybe(via(songs[0], songNamed));
    }
    case "album": {
      const { collections } = await search("albums");
      return sure(via(album(collections, 0) ?? album(collections), albumNamed)) ?? maybe(via(collections[0], albumNamed));
    }
    case "artist": {
      const { collections } = await search("artists");
      return sure(via(titled(collections, 0) ?? titled(collections), artistNamed)) ?? maybe(via(collections[0], artistNamed));
    }
    case "playlist": {
      const { playlists } = await music.library(signal);
      const mine = titled(playlists, 0) ?? titled(playlists);
      if (mine !== undefined) return { item: mineNamed(mine) };
      const { collections } = await search("playlists");
      return sure(via(titled(collections, 0) ?? titled(collections), publicNamed)) ?? maybe(via(collections[0], publicNamed));
    }
    case "mood": {
      const [library, artists, lists] = await Promise.all([music.library(signal), search("artists", 3), search("playlists")]);
      return (
        sure(via(titled(library.playlists, 0), mineNamed)) ??
        sure(via(titled(artists.collections, 0), artistNamed)) ??
        // "Some jazz" is no name. Any good list of it is right, so the first one is.
        sure(via(titled(lists.collections, 0) ?? lists.collections[0], publicNamed))
      );
    }
    case "any": {
      const [{ playlists }, { songs }, { collections: artists }, { collections: albums }] = await Promise.all([music.library(signal), search("songs"), search("artists", 3), search("albums", 3)]);
      const mine = titled(playlists, 0);
      if (mine !== undefined) return { item: mineNamed(mine) };
      const artist = titled(artists, 0);
      const [top] = songs;
      if (artist !== undefined) {
        const isBoth = top !== undefined && song([top], 0) !== undefined && !isArtist(artist.title, top.artists);
        return isBoth ? { either: [artistNamed(artist), songNamed(top)] } : { item: artistNamed(artist) };
      }
      return (
        sure(via(song(songs, 0), songNamed)) ??
        sure(via(album(albums, 0), albumNamed)) ??
        sure(via(top !== undefined && names.some((each) => holdsBoth(each, top)) ? top : undefined, songNamed)) ??
        sure(via(titled(artists), artistNamed)) ??
        sure(via(song(songs), songNamed)) ??
        sure(via(album(albums), albumNamed)) ??
        sure(via(titled(playlists), mineNamed)) ??
        maybe(via(top, songNamed))
      );
    }
  }
};

export const runMusic = async (command: MusicCommand, { music }: Pick<Home, "music">, signal?: AbortSignal): Promise<Answer> => {
  const start = async ({ ref, name }: Item, { on, shuffle }: How): Promise<Answer> => {
    const output = on ?? music.usualOutput;
    const outcome = await music.play(ref, { on: output, shuffle }, signal);
    const why = whyNotPlaying(outcome, output);
    if (why !== null) return { say: why };
    return { say: outcome === "Starting" ? `Starting ${name}. Give it a moment.` : `Playing ${name}.` };
  };
  switch (command.do) {
    case "item":
      return start(command.item, command);

    case "play": {
      const { what, shuffle, on } = command;
      const how: How = { shuffle, ...(on === undefined ? {} : { on }) };
      if (what.kind === "liked") return start({ ref: { kind: "liked", id: "liked" }, name: "your liked songs" }, how);
      if (what.kind === "anything") {
        const { song } = await music.look(signal);
        if (song === null) return { say: "What should I play?", hear: (said) => readPlay(`play ${bareWords(said).replace(/^(?:play|put on) /, "")}`) };
        if (on !== undefined) return runMusic({ topic, do: "move", to: on, plays: true }, { music }, signal);
        return runMusic({ topic, do: "control", action: "resume" }, { music }, signal);
      }
      const found = await lookFor(what, music, signal);
      if (found === null) return { say: `I couldn't find ${what.name}.` };
      if ("item" in found) return start(found.item, how);
      const then = (item: Item): MusicCommand => ({ topic, do: "item", item, ...how });
      if ("maybe" in found) return { say: `Do you mean ${found.maybe.name}?`, hear: (said) => (readAnswer(said) === "yes" ? then(found.maybe) : null) };
      const [artist, song] = found.either;
      return {
        say: `The artist ${artist.name}, or the song by ${song.name.split(" by ").at(-1)}?`,
        hear: (said) => (/\b(?:artist|band|singer|group|first)\b/.test(said) ? then(artist) : /\b(?:song|track|second)\b/.test(said) || isArtist(bareWords(said), song.name.split(" by ").at(-1) ?? "") ? then(song) : null),
      };
    }

    case "control": {
      const why = whyNotPlaying(await music.control(command.action, signal), "tv");
      return { say: why ?? { pause: "Paused.", resume: "Playing on.", next: "Next one.", previous: "Back one." }[command.action] };
    }
    case "restart":
      music.seek(0);
      return { say: "From the top." };
    case "stop": {
      // He may mean the music, or just want quiet. With nothing playing, both are the same.
      if (!music.isSetUp || !(await music.look(signal)).playing) return { say: "Okay." };
      await music.control("pause", signal);
      return { say: "Paused." };
    }

    case "now": {
      const { song, playing } = await music.look(signal);
      if (song === null) return { say: "Nothing is playing." };
      const name = `${bareTitle(song.title)} by ${song.artists}`;
      return { say: playing ? `This is ${name}.` : `It's paused. It was ${name}.` };
    }
    case "coming": {
      const [next] = (await music.look(signal)).upNext;
      return { say: next === undefined ? "Nothing comes after this." : `Next is ${bareTitle(next.title)} by ${next.artists}.` };
    }

    case "volume": {
      const { to, by } = command;
      if (to !== undefined && to > 100) return { say: "A hundred percent is as loud as it gets." };
      if (music.volume === null) await music.look(signal);
      const now = music.volume;
      if (now === null) throw new ServiceError("The volume can't be set from here right now.", "refused");
      if (by !== undefined && (by > 0 ? now >= 100 : now <= 0)) return { say: by > 0 ? "That's as loud as it gets." : "It's already silent." };
      const level = Math.min(100, Math.max(0, to ?? now + (by ?? 0)));
      await music.setVolume(level, signal);
      return { say: `Volume at ${level} percent.` };
    }

    case "move": {
      const { song, playing } = await music.look(signal);
      if (song === null) return { say: "Nothing is playing." };
      await music.moveTo(command.to, signal);
      if (command.plays && !playing) await music.control("resume", signal);
      return { say: command.to === "tv" ? "It's on the TV now." : "It's on here now." };
    }
    case "not-later":
      return { say: "I can start and stop music right away, but not after a while." };
  }
};
