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
7. **Light.** 30 frames per second on the Echo is the floor.
8. **Alive.** He is one drawing of the real cat that breathes, blinks and looks around. No toys, no games, and no moment that is completely still.

## Working on it

- `bun run dev` in `apps/face` shows Benny in a browser.
- `scripts/hub-dev.sh` copies the hub to Josh's dev box (`BENNY_BOX=user@host`), starts it as a trial (not a service) and tunnels it to this Mac. `scripts/hub-dev.sh stop` ends it.
- The hub tells the page its UTC offset, because the Echo's own time zone rules are out of date.
- `ui.html` on the same server shows the interface with a made-up home behind it, so every button works without a hub. `ui.html?state=lights` opens one state; the arrow keys go through all of them.
- `bun scripts/ui-shots.ts <folder>` in `apps/face` photographs every state and checks it: nothing is cut off or overlaps, buttons are at least 64 px, text has contrast 4.5. `bun scripts/ui-check.ts` taps through the main tasks.
- Benny is one approved drawing of the real cat, animated in 2D by [`apps/face/studio/puppet`](../apps/face/studio/puppet/README.md) and played as short clips. The Blender cat next to it (`apps/face/studio`) was the attempt before and is no longer used. `src/benny/film.ts` plays the clips, `cat.ts` draws him and `roam.ts` decides where he goes. Until the clips are in `apps/face/public/benny/` the page runs without him.
- Pictures of Benny, and everything made from them, stay out of git and off other services: `apps/face/public/benny*/` is ignored. A fresh checkout has no cat until those files are copied in.
- Every Blender run, and every drawing, goes through `scripts/render-guard.sh`, on the Mac and on Josh's dev box. It runs one render at a time, waits for room, and stops the render before the machine runs out of memory. The dev box is shared with Josh's other projects, so it is only used when the guard says there is room.

## Playing him on the Echo

Measured on the Echo on 2026-12-25 with `apps/shell/video-test/run.ts`, with stand-in clips of 1920x800 (800 color, 800 matte, 320 of mouth shapes):

| | |
| --- | --- |
| H.264, 30 a second, hardware decoder | every picture shown, also with panels sliding over it |
| Cost of clip and page | about 1.2 of 8 cores, 470 MB, 670 MB left free |
| One WebCodecs queue, next clip after the end | no gap |
| One WebCodecs queue, cut in the middle | the new clip shows after 43 ms |
| Two `<video>` elements | 260 ms standing still at each change |
| Decoder with nothing to wait for | 211 pictures a second |
| `backdrop-filter: blur` over it | 20 a second, so never |

So: H.264 (Annex B, a key picture first, access unit delimiters) through one WebCodecs queue. The interface alone runs at 60 a second there.

## Look

- Benny has no fixed side. The page tells him which part of the floor is free (`setRoom`), and he goes there by himself when a place opens.
- One dock with five places: Home, Music, Lights, Timers, Agents. Nothing is deeper than two taps, and a place closes by itself after a minute or so.
- First things first: a question that needs a yes, then a ringing timer, then the conversation, then the open place.
- Inter, large and heavy, white on a dark violet evening. By day it is light, at night nearly black; the clock decides unless Settings says otherwise. Orange means a lamp that is on, the microphone, or something that wants an answer, and nothing else.
- Flat tiles in one tint, big round corners, no outlines, no blur (the Echo is too slow for it). Only position and opacity are animated.
- Few words, readable from across a room. Every failure says in one plain sentence what happened.
