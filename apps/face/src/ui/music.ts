/** Music: what is playing, and finding something else. */
import type { MusicItem, MusicList, MusicOutput, QueueItem, Tap } from "../../../../packages/protocol/src/index";
import { artwork, connectionNote, emptyNote, iconButton, lines, pill, songTime } from "./bits";
import type { Context, View } from "./context";
import { button, clean, el, setLabel, setText, show } from "./dom";
import { slider } from "./drag";
import { icon, type IconName, setIcon } from "./icons";
import { keyboard } from "./keyboard";

const KIND: Record<MusicItem["kind"], IconName> = { song: "music", album: "album", artist: "artist", playlist: "queue", "my-playlist": "queue", liked: "heart" };

export function music(ctx: Context): View {
  const { model } = ctx;
  // PLAYING
  const art = artwork("large"), words = lines(), now = el("div", "playing", [art.root, words.root]);
  const at = el("span"), length = el("span"), times = el("div", "times", [at, length]);
  const place = slider("Place in the song", {
    move: (v) => setText(at, songTime(v * (model.music?.durationMs ?? 0))),
    end: (v) => { const m = model.music; if (!m) return; const positionMs = Math.round(v * m.durationMs); model.apply({ type: "music", music: { ...m, positionMs } }); void ctx.tap({ what: "music.seek", positionMs }); ctx.draw(); },
  });
  const control = (action: "play" | "pause" | "next" | "previous") => void ctx.tap({ what: "music.control", action });
  const play = iconButton("play", "Play", () => {
    const m = model.music;
    if (!m) return;
    model.apply({ type: "music", music: { ...m, positionMs: model.musicPosition(), playing: !m.playing } });
    control(m.playing ? "pause" : "play");
    ctx.draw();
  }, "main");
  const volume = slider("Volume", { end: (v) => void ctx.tap({ what: "music.volume", percent: Math.round(v * 100) }) });
  const loud = el("div", "volume", [icon("volumeLow"), volume.root, icon("volume")]);
  const player = el("div", "player", [now, place.root, times, el("div", "controls", [iconButton("previous", "Previous song", () => control("previous")), play, iconButton("next", "Next song", () => control("next")), loud])]);

  // WHERE IT PLAYS
  let choosing = false;
  const output = pill("Echo", () => { choosing = !choosing; ctx.draw(); }, "volume"), outputs = el("div", "choices");

  // LISTS
  interface Page { title: string; list: MusicList | null; queue?: boolean; item?: MusicItem; error?: string }
  let pages: Page[] = [], typing = false, drawnPage: unknown = null, starting = "";
  const open = async (title: string, what: Tap, item?: MusicItem) => {
    const page: Page = { title, list: null, item };
    pages.push(page);
    ctx.draw();
    const done = await ctx.tap(what);
    if (done?.ok && done.list) page.list = done.list; else page.error = done && !done.ok ? done.message : "That didn't load.";
    ctx.draw();
  };
  const start = async (item: MusicItem, shuffle = false) => {
    if (starting) return;
    starting = item.id;
    drawnPage = null;
    ctx.draw();
    const done = await ctx.tap({ what: "music.play", item: { kind: item.kind, id: item.id }, ...(shuffle ? { shuffle } : {}) });
    starting = "";
    drawnPage = null;
    if (done?.ok) pages = [];
    ctx.draw();
  };
  const look = (item: MusicItem) => item.kind === "song" ? void start(item) : void open(clean(item.title, 60), { what: "music.look", item: { kind: item.kind, id: item.id } }, item);
  const row = (title: string, about: string, name: IconName, artUrl: string | undefined, onPress: (() => void) | null, busy = false) => {
    const picture = artwork("small"), text = lines();
    picture.set(artUrl);
    if (name !== "music") picture.root.replaceChildren(icon(name));
    text.set(clean(title, 90), busy ? "Starting…" : clean(about, 90));
    return onPress ? button("item", title, onPress, [picture.root, text.root]) : el("div", "item", [picture.root, text.root]);
  };
  const shelves = el("div", "shelves", ([
    ["Liked songs", "heart", { what: "music.browse", list: "liked" }], ["Playlists", "queue", { what: "music.browse", list: "playlists" }], ["Recent", "recent", { what: "music.browse", list: "recent" }],
  ] as const).map(([name, mark, what]) => button("shelf", name, () => void open(name, what), [icon(mark), el("b", "", [name])])));
  const upNext = button("shelf", "Up next", () => { pages.push({ title: "Up next", list: null, queue: true }); ctx.draw(); }, [icon("album"), el("b", "", ["Up next"])]);
  shelves.append(upNext);

  const back = iconButton("left", "Back", () => { if (typing) { typing = false; keys.close(); } else pages.pop(); ctx.draw(); }, "filled");
  const listTitle = el("h1"), playAll = pill("Play", () => { const p = pages.at(-1); if (p?.item) void start(p.item); }, "play", "main"), shuffle = pill("Shuffle", () => { const p = pages.at(-1); if (p?.item) void start(p.item, true); }, "shuffle");
  const all = el("div", "scroll-row", [playAll.root, shuffle.root]), rows = el("div", "items"), listNote = emptyNote(), body = el("div", "scroll", [listNote.root, rows]);
  const keys = keyboard({
    change: () => {},
    done: (query) => { if (!query) return; typing = false; keys.close(); void open(`“${query}”`, { what: "music.search", query }); },
  });
  const find = iconButton("search", "Search", () => { typing = true; keys.open(); ctx.draw(); }, "filled");

  const title = el("h1", "", ["Music"]), note = emptyNote();
  const main = el("div", "", [el("header", "head", [title, output.root, find]), outputs, note.root, player, shelves]);
  const listing = el("div", "listing", [el("header", "head", [back, listTitle]), all, body]), typed = el("div", "typing", [el("header", "head", [iconButton("left", "Back", () => { typing = false; keys.close(); ctx.draw(); }, "filled"), keys.field])]);
  const root = el("section", "view", [main, listing, typed, keys.root]);
  window.addEventListener("keydown", (e) => { if (!typing || e.metaKey || e.ctrlKey) return; if (e.key === "Escape") { typing = false; keys.close(); ctx.draw(); } else keys.press(e.key); e.preventDefault(); e.stopPropagation(); }, true);

  let offered = "";
  const offer = (list: MusicOutput[]) => {
    const key = JSON.stringify([list, choosing]);
    if (key === offered) return;
    offered = key;
    outputs.replaceChildren(...list.map((o) => button(`choice${o.active ? " on" : ""}`, o.name, () => { choosing = false; ctx.draw(); if (!o.active) void ctx.tap({ what: "music.moveTo", output: o.id }); }, [icon(o.id === "tv" ? "tv" : "echo"), el("b", "", [clean(o.name, 24)]), el("span", "soft", [o.active ? "Playing here" : o.power === "off" ? "Off, takes a moment" : o.power === "waking" ? "Turning on" : ""])])));
  };
  const drawList = (page: Page) => {
    const queue = page.queue ? model.musicPanel?.queue ?? [] : null, key = page.queue ? JSON.stringify(queue) : page.list ?? page.error ?? page;
    if (key === drawnPage) return;
    drawnPage = key;
    const items = page.list?.items ?? [];
    rows.replaceChildren(...(queue
      ? queue.map((q: QueueItem) => row(q.title, q.artist, "music", q.artUrl, q.entry && model.musicPanel?.can.skipTo ? () => { pages = []; ctx.draw(); void ctx.tap({ what: "music.skipTo", entry: q.entry! }); } : null))
      : items.map((i) => row(i.title, i.detail ?? "", KIND[i.kind] ?? "music", i.artUrl, () => look(i), starting === i.id))));
    body.scrollTop = 0;
    listNote.set(page.error ? { title: "That didn't work", about: page.error } : queue ? (queue.length ? null : { title: "Nothing is waiting" }) : !page.list ? { title: "Loading…" } : items.length ? null : { title: "Nothing found" });
  };

  return {
    root,
    opened() { pages = []; typing = choosing = false; keys.close(); },
    update() {
      const state = model.musicPanel, online = model.connection === "online", why = connectionNote("Music is", state, online), song = online ? model.music : null, page = pages.at(-1);
      root.classList.toggle("typing", typing);
      show(main, !page && !typing);
      show(listing, !!page && !typing);
      show(typed, typing);
      if (page) {
        setText(listTitle, page.title);
        show(all, !!page.item && !!page.list?.items.length);
        playAll.set(page.item && starting === page.item.id ? "Starting…" : "Play");
        drawList(page);
        return;
      }
      drawnPage = null;
      note.set(song || choosing ? null : why ?? { title: "Nothing is playing", about: "Pick something below, or just ask me for a song." });
      const places = state?.outputs ?? [], active = places.find((o) => o.active);
      const reachable = online && (!why || state?.connection === "unreachable"), pick = choosing && places.length > 0 && reachable;
      show(output.root, places.length > 0 && reachable);
      show(find, reachable);
      output.set(clean(active?.name ?? song?.where ?? places[0]?.name ?? "", 18));
      show(player, !!song && !pick);
      show(outputs, pick);
      if (pick) offer(places);
      show(shelves, reachable && !pick);
      show(upNext, (state?.queue.length ?? 0) > 0);
      shelves.classList.toggle("tall", !song);
      if (!song) return;
      art.set(song.artUrl);
      words.set(clean(song.title, 90), clean(song.artist, 90));
      setIcon(play, song.playing ? "pause" : "play");
      setLabel(play, song.playing ? "Pause" : "Play");
      const spot = model.musicPosition();
      show(place.root, song.durationMs > 0);
      show(times, song.durationMs > 0);
      place.enable(state?.can.seek ?? false);
      place.set(song.durationMs > 0 ? spot / song.durationMs : 0);
      if (!place.root.classList.contains("dragging")) setText(at, songTime(spot));
      setText(length, songTime(song.durationMs));
      loud.style.visibility = state?.volume == null ? "hidden" : "";
      if (state?.volume != null) volume.set(state.volume / 100);
    },
  };
}
