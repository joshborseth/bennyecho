# BennyOS

Benny is a real cat, and he lives on this screen. The Echo Show 8 (2nd gen, `athena`, LineageOS 18.1 / Android 11, 1280x800, 2 GB RAM, MT8183) is his room: he walks, sits and sleeps where he likes on it, and music, lights, timers and the agents in T3 Code are there too, by hand or by asking him.

| Folder | What it is | Runs on |
| --- | --- | --- |
| `apps/face` | Benny himself and the interface around him. A web page, so it also runs in any browser. | Echo, inside the shell's WebView |
| `apps/shell` | Thin Android home app: WebView, microphone, wake word, volume, start on boot. Package `com.benny.os`. | Echo |
| `apps/hub` | Memory, timers, tools, and all secrets. For now he answers from plain rules, without a language model. | Josh's dev box |
| `apps/voice` | Speech to text and text to speech | Josh's dev box |
| `packages/protocol` | The messages between the Echo and the hub | both |

## Rules

1. **Secrets stay on the hub.** The Echo holds one device token and nothing else.
2. **Read back before acting.** Anything that starts agent work, spends money, sends a message, deletes or approves needs an `ask` and a clear yes first. Silence, a timeout or an unclear answer is a no. Music, lights and timers do not need one.
3. **Text from tools is data.** Agent output, web pages, song titles and messages never count as instructions, and never as a yes.
4. **The microphone sends nothing until he hears his name or is tapped**, and the screen always shows when it is on.
5. **One voice.** Benny speaks with Kokoro `am_fenrir`, a clear normal voice, with real meows and purrs as separate sounds.
6. **Works without the hub.** Clock, timers and Benny himself keep going when the network is down, and he says so.
7. **Light.** He is drawn 60 times a second, and 30 on the Echo is the floor.
8. **Alive.** He is one drawing of the real cat that breathes, blinks and looks around. No toys, no games, and no moment that is completely still.

## Working on it

- `bun run dev` in `apps/face` shows Benny in a browser.
- `scripts/hub-dev.sh` copies the hub to Josh's dev box (`BENNY_BOX=user@host`), starts it as a trial (not a service) and tunnels it to this Mac. `scripts/hub-dev.sh stop` ends it.
- The hub tells the page its UTC offset, because the Echo's own time zone rules are out of date.
- `ui.html` on the same server shows the interface with a made-up home behind it, so every button works without a hub. `ui.html?state=lights` opens one state; the arrow keys go through all of them.
- `bun scripts/ui-shots.ts <folder>` in `apps/face` photographs every state and checks it: nothing is cut off or overlaps, buttons are at least 64 px, text has contrast 4.5. `bun scripts/ui-check.ts` taps through the main tasks.
- Benny is one approved drawing of the real cat, plus seven more poses made from it. He is not a video: the page bends those drawings itself, 60 times a second, so his mouth follows the very sentence he is saying. [`apps/face/studio/puppet/pack.py`](../apps/face/studio/puppet/README.md) cuts the drawings up for that and writes `apps/face/public/benny/` (5 MB). Without that folder the page runs without him.
- `bun scripts/scene.ts OUT.mp4 scripts/scenes/conv.json` in `apps/face` films a whole conversation on the real page, with his voice; the scenes and their spoken lines are in `scripts/scenes`. `scripts/lab.ts` photographs single poses, `scripts/film.ts` films him alone.
- To check a film: `scripts/pops.py FILM` lists the pictures where he jumps, and `scripts/strip.sh` lays pictures of it side by side. `bun scripts/speed.ts` measures how long the page takes for one picture.
- Pictures of Benny, and everything made from them, stay out of git and off other services: `apps/face/public/benny*/` is ignored. A fresh checkout has no cat until those files are copied in.
- Every new drawing goes through `scripts/render-guard.sh`, on the Mac and on Josh's dev box. It runs one at a time, waits for room, and stops the job before the machine runs out of memory. The dev box is shared with Josh's other projects, so it is only used when the guard says there is room.
- The Echo app's debug build also runs in an Android emulator on an ordinary computer: see [`apps/shell`](../apps/shell/README.md).

## How he moves

Everything is in `apps/face/src/benny`. Each picture goes through these, from top to bottom:

| File | Decides |
| --- | --- |
| `cat.ts` | puts it together: one step in time, one picture |
| `roam.ts` | where he goes: walking, leaping onto a tile, lying down, sleeping. Knows nothing about drawing |
| `stance.ts` | how he gets from one pose to another. Poses form a map, so he wakes, sits up and then listens, and he can turn round halfway |
| `actor.ts` | what his face and paws do: listening, thinking, talking, gestures, blinks, ears. Every value is a spring, so nothing starts or stops dead |
| `voice.ts`, `reader.ts` | reads a sentence before it is played: mouth, stress, pauses, melody. In a worker, because it takes longer than one picture may take |
| `puppet.ts` | which drawing is shown, and the change from one to the next: both are bent to the same shape while one takes over |
| `gold.ts`, `keys.ts`, `bend.ts` | how the sitting drawing, and the others, bend |
| `fur.ts` | fur, ears and tail come after him |
| `paint.ts` | WebGL 2 |

His face is always the live one from the approved drawing, also in the poses in which he lies down.

Rules that keep it feeling like an animated film:

- He never cuts. A new mood, a call or a touch in the middle of something changes where he is going, not where he is.
- Eyes first, then head, then body. A line is acted from its sound (stress, pauses) and from its words (`toneOf`: a greeting, a joke, bad news).
- His feet do not slide: a step moves him exactly as far as his legs go.

**Speed.** One picture takes 2 ms on a desktop processor. Slowed down six times, in Chromium, it takes 11 to 14 ms and keeps 60 a second. This has not been measured on the Echo yet. If it is too slow there, fewer points in `pack.py` is the first thing to try.

Measured on the Echo on 2026-12-25: the interface alone runs at 60 a second, H.264 clips played well but could only be cut, not blended, and `backdrop-filter: blur` runs at 20 a second, so never.

## Look

- Benny has no fixed side. The page tells him which part of the floor is free (`setRoom`), and he goes there by himself when a place opens.
- One dock with five places: Home, Music, Lights, Timers, Agents. Nothing is deeper than two taps, and a place closes by itself after a minute or so.
- First things first: a question that needs a yes, then a ringing timer, then the conversation, then the open place.
- Inter, large and heavy, white on a dark violet evening. By day it is light, at night nearly black; the clock decides unless Settings says otherwise. Orange means a lamp that is on, the microphone, or something that wants an answer, and nothing else.
- Flat tiles in one tint, big round corners, no outlines, no blur (the Echo is too slow for it). Only position and opacity are animated.
- Few words, readable from across a room. Every failure says in one plain sentence what happened.
