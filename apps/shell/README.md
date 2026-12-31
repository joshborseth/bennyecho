# Benny on the Echo

A thin Android app (`com.benny.os`, Kotlin, Android 11 and up, arm64) that fills the screen with the page
from `apps/face` and gives it a microphone, a wake word, the volume keys and a settings screen.

```
scripts/echo.sh build      # bundles apps/face/dist, or a placeholder if it has not been built
scripts/echo.sh install
scripts/echo.sh run        # over whatever is on the screen
scripts/echo.sh stop       # and whatever was there before comes back
scripts/echo.sh            # the rest: shot, perf, measure, logs, test, wakes
```

Needs JDK 21 and Homebrew's `android-commandlinetools` with `platforms/android-36` and
`build-tools/35.0.0`. The first build also downloads the speech model (40 MB) into `.model/`.
Build `apps/face` first (`bun run build` there) to get the real Benny.

## What the page gets

`window.BennyDevice` exists before any of the page's scripts run, and only on the bundled page:

| | |
| --- | --- |
| `hubUrl`, `token` | From the settings screen. `hubUrl` is like `ws://10.0.0.5:5210`, without the `/link`; both may be `""`. |
| `muted`, `volume` | As they are now. |
| `startListening()`, `stopListening()` | As if he had heard his name, or they had finished. |
| `setSpeaking(on)` | Call around every sound he makes. See below. |
| `setMuted(on)` | Remembered. Muting closes the microphone completely. |
| `setBrightness(0..1)` | A share of the brightness chosen on the settings screen. Not remembered. |
| `openSettings()` | |

Everything else arrives as `benny-device` events on `window`, with one of these in `detail`:

```ts
{ type: "wake" }                      // his name; "listening" follows
{ type: "listening", on: boolean }    // false also answers a startListening() that cannot be done
{ type: "audio", pcm: ArrayBuffer }   // 1280 bytes: 40 ms of 16 kHz mono s16le, only while listening
{ type: "level", value: number }      // 0..1, with each new piece of sound
{ type: "words", text: string }       // what the Echo itself made of the sentence, just after listening ends
{ type: "volume", value: number }     // 0..1
{ type: "muted", on: boolean }
```

So sending sound to the hub is `addEventListener("benny-device", ({ detail }) => detail.type === "audio" &&
socket.send(detail.pcm))`. It crosses from Android as real binary, through an AndroidX WebMessageListener
(`JavaScriptReplyProxy.postMessage(byte[])`), wrapped by `app/src/main/assets/bridge.js`. A
WebMessagePort would carry the same ArrayBuffers, but this way events and sound share one ordered channel,
the page has no port to wait for, and no other site can ever reach it. A WebView without binary messages
gets base64 instead, and the page cannot tell.

After a wake, the first sound is from the moment his name ended (he takes about half a second to be sure,
so a few pieces arrive at once). After `startListening()` it is from half a second before.

## The microphone

It records only while Benny is on the screen, alive, and not muted. Otherwise there is no recording at all,
rather than one that is ignored. That includes the button on top of the Echo. Until he is woken, sound stays
in a two-second buffer in memory; it is never written to storage or the log.

`ears/` does the listening and knows nothing about Android, so its tests run on a Mac:

- **His name**: Vosk's small English model, allowed to choose only between "Benny", names and words that sound
  like it, and "something else". One recogniser follows along; when it thinks it heard him, a second one
  listens to that moment again and has the last word. In a quiet room neither runs.
- **The end of a sentence**: 0.8 s back near the loudness of the room before they spoke. If the room is as
  loud as they are, 1.6 s without a new word. Never more than 15 s, and 6 s if nothing is said.
- **While he is talking** only "hey Benny" wakes him, because this Echo offers apps no echo cancellation
  and he may well say his own name.

`scripts/echo.sh test` runs the tests, with speech from this Mac's own voices. To try other settings, put
16 kHz mono WAV files in folders called `pos` (his name) and anything else (not his name), and run:

```
BENNY_MODEL=$PWD/.model/vosk-model-small-en-us-0.15 BENNY_CORPUS=/path/pos:/path/other ./gradlew :ears:test --tests '*CorpusTest*'
```

Measured that way on 2026-12-25, on voices that were not used for tuning (Piper, Kokoro and macOS):

| | Quiet room | Far away | Over music |
| --- | --- | --- | --- |
| "Benny" and "hey Benny" heard | 334 of 410 | 297 of 410 | 296 of 410 |
| Woken by Jenny, Kenny, Penny, Lenny or Denny | 6 of 1,025 | 3 of 1,025 | 2 of 1,025 |

"Hey Benny" is heard more reliably than "Benny". Real people reading books (LibriSpeech, 2 h 52 min) woke
him twice. Some accents, Indian English among them, say "Penny" without a puff of air after the P, and that
still wakes him.

## The rest

- **Settings**: `openSettings()`, or hold both volume keys for a second and a half if the page is broken.
- **Home app**: installing changes nothing. "Use Benny as the home app" adds him to Android's list and opens
  it. Android then starts him after every boot, and the same button switches away again.
- **Crashes**: when the page's process dies it is replaced at once, or after a growing pause if it keeps
  dying within a minute.
- **Debug build** (`echo.sh --debug`): can also play a WAV file into the running app in place of the
  microphone, and count wakes on the Echo itself (`echo.sh wakes`). The release build has neither.

## Without an Echo

The debug build also runs in an Android emulator on an ordinary computer, without a window. Checked on
2026-12-31 with Android 14, the Echo's screen size and its 2 GB:

```
sdkmanager "system-images;android-34;default;x86_64"
avdmanager create avd -n benny-echo -k "system-images;android-34;default;x86_64"
# in the new benny-echo.avd/config.ini: hw.lcd.width=1280, hw.lcd.height=800, hw.lcd.density=160, hw.ramSize=2048
emulator -avd benny-echo -no-window -no-audio -gpu swiftshader_indirect &
export ECHO_SERIAL=emulator-5554
scripts/echo.sh --debug install && scripts/echo.sh run
```

- A hub on the same computer is `10.0.2.2:5210` from inside the emulator.
- There is no microphone, so say things to him from a file (16 kHz mono WAV, for example from `apps/voice`):
  `adb push hey.wav /data/local/tmp/`, then
  `adb shell am broadcast -n com.benny.os/.PlayFileReceiver -e file /data/local/tmp/hey.wav`.
  After the first one, leave the app and open it again once, so that it changes from the microphone to files.
- `echo.sh shot`, `perf` and `measure` work there too. The speed says nothing about the Echo: there is no
  graphics chip, and the processor is another one.
- The Android 17 image with 16 KB pages (`android-37.1`) did not work without a window: Android's own display
  service stops whenever the screen is read back.
