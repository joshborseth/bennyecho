# Benny's voice and ears

A small HTTP service for the hub. It turns text into Benny's speaking voice, and speech into text.
Everything runs on this machine's CPU. No audio or text leaves it or is written to its logs.

| | Uses | Why |
| --- | --- | --- |
| Voice | Kokoro v1.0, voice `am_fenrir`, on OpenVINO | One clear, normal voice. OpenVINO was about a third faster than ONNX Runtime here. |
| Ears | Parakeet TDT 0.6B v2, int8, with vocabulary hints | The most accurate of the seven tried, and faster than Whisper base. |
| Was that speech? | Silero VAD v6 | Stops noise before it can become words. |
| Meows and purrs | Real recordings in `sounds/`, all CC0 | Sources are in [`sounds/SOURCES.md`](sounds/SOURCES.md). |

## Run it

```sh
cd apps/voice
uv sync
uv run python scripts/fetch_models.py     # about 1 GB, every file checked against a checksum
uv run python -m benny_voice              # http://127.0.0.1:5211
```

If the two Kokoro files are already on the machine, this copies them instead of downloading:

```sh
uv run python scripts/fetch_models.py --kokoro-from ~/.cache/kokoro-trial/models
```

To keep it running, see [`systemd/benny-voice.service.example`](systemd/benny-voice.service.example).

## Ask it things

**`POST /speak`** with `{"text": "Your timer is done."}` returns one whole WAV file, 24 kHz mono.

- Add `"format": "mp3"` for MP3.
- Send Markdown, emoji, times, money and units as they are. It works out how to say them.
- `204` means there was nothing to say, such as text that was only emoji.
- Send one sentence at a time. Time grows with length, so a short first sentence starts him talking sooner.

**`POST /transcribe`** with a body of 16 kHz mono signed 16-bit PCM, or a WAV file, returns:

```json
{"text": "Benny, play some Fleetwood Mac.", "confidence": 0.97, "noSpeech": false}
```

- Add names worth listening for: `/transcribe?hint=Fleetwood%20Mac,Queen`. Up to 100, and `hint` can repeat.
- With `noSpeech` true, `text` is always empty.
- A high `confidence` can still be wrong. Do not use it alone to accept a yes.
- At most 60 seconds at a time.

**`GET /health`** answers only once both models are loaded.

Errors come back as `{"error": "..."}`: 400 or 413 for a bad request, 500 if the voice failed.

## Settings

| Variable | Default | |
| --- | --- | --- |
| `BENNY_VOICE_HOST` | `127.0.0.1` | There is no password, so keep it local. |
| `BENNY_VOICE_PORT` | `5211` | |
| `BENNY_VOICE_VOCABULARY` | `Benny,Joshify,T3 Code` | Names he should always know |
| `BENNY_VOICE_MODELS` | `models/` | |
| `BENNY_VOICE_NAME` | `am_fenrir` | Any Kokoro voice |
| `BENNY_VOICE_SPEED` | `1.0` | |
| `BENNY_VOICE_TTS_ENGINE` | `openvino` on Intel and AMD, `onnxruntime` elsewhere | On ARM, OpenVINO returned broken audio. If it ever does so here, the service notices and switches. |
| `BENNY_VOICE_TTS_THREADS` | `10` | Best on Josh's dev box, which has 10 real cores. 14 was slower. |
| `BENNY_VOICE_STT_THREADS` | `6` | |

## Check it

```sh
uv run pytest                              # model tests are skipped until the models are fetched
uv run python scripts/benchmark.py         # needs the service running, takes about 40 seconds
uv run python scripts/make_sounds.py       # rebuilds sounds/ from the original recordings
```

All test speech is generated. Nothing here opens a microphone.

## What was measured

On Josh's dev box (Xeon E5-2660 v3, no GPU), 2026-12-25. All speech was generated, so real voices in Josh's
kitchen are still untested.

**Choosing the ears.** 45 short commands in 12 synthetic voices, plain and with noise or echo added. Whisper
base had 23 of them. Time is the median for one command with 6 threads and nothing else running.

| Model | Time | Words wrong: clean | Noisy | Echoey room |
| --- | --- | --- | --- | --- |
| **Parakeet TDT 0.6B v2 int8** | 201 ms | 1.4% | 3.4% | 3.8% |
| Parakeet Unified 0.6B int8 | 197 ms | 1.9% | 3.4% | 3.4% |
| Moonshine base | 72 ms | 7.2% | 7.7% | 9.1% |
| Whisper base.en | 479 ms | 1.9% | 5.7% | 7.6% |
| Whisper tiny.en, distil-small.en, small.en | 215, 1108, 1208 ms | not measured | | |

The two Parakeets are close. v2 got "Benny" right 30 times out of 30, Unified 28.

**Choosing the voice engine.** 12 new sentences, each spoken once, 10 threads:

| Engine | Median | 9 in 10 within |
| --- | --- | --- |
| **OpenVINO** | 483 ms | 794 ms |
| ONNX Runtime | 624 ms | 1207 ms |

The int8 Kokoro file was no faster on this older CPU.

**The whole service**, from `scripts/benchmark.py`: 20 commands with noise and echo, and 10 replies.

| | Machine quiet | Machine very busy (load 125) |
| --- | --- | --- |
| Speaking a sentence | median 384 ms, slowest 908 ms | median 1568 ms, slowest 4425 ms |
| Understanding a command | median 255 to 269 ms | median 604 to 679 ms |
| Words wrong: clean, noisy, echoey | 4.7%, 4.7%, 6.5% | the same |
| "Benny" spelled right | 21 of 21 | 21 of 21 |
| Noise, music, silence and cat sounds ignored | 24 of 24 | 23 of 23 |

The quiet column was measured just before the last changes to the speech engine's settings, because
other work kept the machine busy afterwards. The busy column is the finished service.

Eight of the ten misses in the quiet run came from the same three clips, each wrong again with noise or
echo: two rushed synthetic readings, and a British voice whose "mom" is heard as "mum".

It uses about 2.7 GB of memory and stays there. A repeated short reply such as "Sure." is remembered and
takes about 2 ms.
