"""How fast and how accurate the voice service is, in about a minute.

    uv run python scripts/benchmark.py [--url http://127.0.0.1:5211]

The service must be running. Test speech is generated with other Kokoro voices and kept in
.work/clips. No microphone is used.
"""

import argparse
import io
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
import soundfile as sf
import soxr

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from benny_voice import config

COMMANDS = [
    "Hey Benny, what time is it?", "Benny, play some Fleetwood Mac.", "Set a timer for ten minutes.",
    "Benny, what are the agents working on?", "Turn off the living room lights.", "Yes.", "No.",
    "Yes, go ahead.", "No, cancel that.", "Pause the music.", "Good morning, Benny.",
    "Benny, start a new thread on the Joshify project.", "What needs my attention?",
    "Set a pasta timer for eight minutes and thirty seconds.", "Remind me to call mom at five.",
    "Did the tests pass on the billing branch?", "Benny, tell the agent to rebase and try again.",
    "How long is left on my timer?", "Thanks, Benny.", "Open the pull request in T3 Code.",
]
VOICES = ["af_heart", "am_michael", "bf_emma", "bm_george", "af_nicole", "am_puck"]
REPLIES = [
    "Sure.", "Okay, playing it now.", "Your pasta timer is done.", "It's 3:05 PM.",
    "The build on the billing branch failed with 2 type errors.", "I could not reach the hub.",
    "It's 21°C, with a 40% chance of rain.", "Nothing needs you right now.",
    "The agent in Joshify wants to know if it can delete the old migration.",
    "You have three threads waiting, and one of them has been stuck since last night.",
]
SMALL = {"10": "ten", "8": "eight", "30": "thirty", "5": "five", "2": "two", "21": "twenty one", "40%": "forty percent"}


def plain(text: str) -> list[str]:
    text = re.sub(r"[^a-z0-9%' ]", " ", text.lower().replace("what's", "what is").replace("t 3", "t3"))
    return " ".join(SMALL.get(w, w) for w in text.split()).split()


def wrong_words(said: list[str], heard: list[str]) -> int:
    row = list(range(len(heard) + 1))
    for i, a in enumerate(said, 1):
        above, row[0] = row[0], i
        for j, b in enumerate(heard, 1):
            above, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, above + (a != b))
    return row[-1]


def post(url: str, body: bytes) -> tuple[bytes, float]:
    started = time.perf_counter()
    with urllib.request.urlopen(urllib.request.Request(url, body), timeout=60) as reply:
        data = reply.read()
    return data, (time.perf_counter() - started) * 1000


def pcm(samples: np.ndarray) -> bytes:
    return (np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes()


def clips() -> list[tuple[str, np.ndarray]]:
    home, kokoro, made = ROOT / ".work" / "clips", None, []
    home.mkdir(parents=True, exist_ok=True)
    for i, text in enumerate(COMMANDS):
        path = home / f"{i:02d}-{VOICES[i % 6]}.wav"
        if not path.exists():
            if kokoro is None:
                from kokoro_onnx import Kokoro

                kokoro = Kokoro(str(config.MODELS / "kokoro-v1.0.onnx"), str(config.MODELS / "voices-v1.0.bin"))
            voice = VOICES[i % 6]
            x, rate = kokoro.create(text, voice=voice, speed=1.1, lang="en-gb" if voice[0] == "b" else "en-us")
            sf.write(path, soxr.resample(x, rate, 16_000), 16_000, subtype="PCM_16")
        made.append((text, sf.read(path)[0]))
    return made


def pink(rng: np.random.Generator, n: int) -> np.ndarray:
    f = np.fft.rfft(rng.standard_normal(n))
    x = np.fft.irfft(f / np.sqrt(np.maximum(np.arange(len(f)), 1)), n)
    return x / np.sqrt((x**2).mean())


def placed(rng: np.random.Generator, x: np.ndarray, where: str) -> np.ndarray:
    """The clip as it is, with loud background noise, or from across an echoey room."""
    if where == "room":
        n = 5600
        echo = rng.standard_normal(n) * np.exp(-np.arange(n) / 960)
        echo *= 0.7 / np.sqrt((echo**2).sum())
        echo[0] = 1
        x = np.convolve(x, echo)
    x = np.pad(x / np.abs(x).max() * (0.05 if where == "room" else 0.35), (4800, 6400))
    below = {"clean": None, "noise": 10, "room": 18}[where]
    return x if below is None else x + pink(rng, len(x)) * np.sqrt((x**2).mean()) * 10 ** (-below / 20)


def not_speech(rng: np.random.Generator) -> dict[str, np.ndarray]:
    t = np.arange(48_000) / 16_000
    beat = np.exp(-((t * 2) % 1) * 12)
    chord = sum(np.sin(2 * np.pi * f * t) for f in (220, 277.2, 329.6, 440)) / 4
    sounds = {
        "silence": np.zeros(48_000), "faint hiss": rng.standard_normal(48_000) * 0.002,
        "room noise": pink(rng, 48_000) * 0.01, "loud fan": pink(rng, 48_000) * 0.1,
        "mains hum": 0.05 * np.sin(2 * np.pi * 60 * t), "clicks": (rng.random(48_000) > 0.9995) * 0.6,
        "music": 0.25 * chord * (0.4 + beat) + 0.1 * beat * rng.standard_normal(48_000),
        "beep": 0.3 * np.sin(2 * np.pi * 1000 * t) * (t % 1 < 0.3), "nothing at all": np.zeros(0),
    }
    for path in sorted((ROOT / "sounds").glob("*.wav")):
        x, rate = sf.read(path)
        sounds[path.stem] = soxr.resample(x, rate, 16_000)
    return sounds


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", default=f"http://{config.HOST}:{config.PORT}")
    url = parser.parse_args().url.rstrip("/")
    hear = f"{url}/transcribe?" + urllib.parse.urlencode({"hint": "Fleetwood Mac"})
    began, rng = time.perf_counter(), np.random.default_rng(5)

    print("Speaking, each sentence once (server cache is empty only on the first run):")
    times, seconds, wrong, total, spoken = [], 0.0, 0, 0, []
    for text in REPLIES:
        sound, ms = post(f"{url}/speak", json.dumps({"text": text}).encode())
        x, rate = sf.read(io.BytesIO(sound))
        times.append(ms)
        seconds += len(x) / rate
        spoken.append((text, sound))
        print(f"  {ms:5.0f} ms for {len(x) / rate:.1f} s   {text}")
    print(f"  median {np.median(times):.0f} ms, slowest {max(times):.0f} ms, {sum(times) / 1000 / seconds:.2f} s of work per second of speech")

    print("His own words, read back by the listener:")
    for text, sound in spoken:
        heard = json.loads(post(hear, sound)[0])["text"]
        said = plain(text.replace("°C", " degrees celsius").replace("3:05 PM", "3 05 pm"))
        errors = wrong_words(said, plain(heard.replace("°C", " degrees celsius").replace(":", " ")))
        wrong, total = wrong + errors, total + len(said)
        if errors:
            print(f"  said {text!r}, heard {heard!r}")
    print(f"  {wrong} of {total} words differ")

    print("Listening:")
    recordings = clips()
    for where in ("clean", "noise", "room"):
        times, wrong, total, exact, bennys, found = [], 0, 0, 0, 0, 0
        for text, x in recordings:
            reply, ms = post(hear, pcm(placed(rng, x, where)))
            heard = json.loads(reply)["text"]
            errors = wrong_words(plain(text), plain(heard))
            times.append(ms)
            wrong, total, exact = wrong + errors, total + len(plain(text)), exact + (not errors)
            if "Benny" in text:
                bennys, found = bennys + 1, found + ("Benny" in heard)
            if errors:
                print(f"    {where}: said {text!r}, heard {heard!r}")
        print(f"  {where:5} {wrong / total:6.1%} words wrong, {exact}/{len(recordings)} perfect, Benny {found}/{bennys}, "
              f"median {np.median(times):.0f} ms, slowest {max(times):.0f} ms")

    print("Things that are not speech:")
    invented = 0
    sounds = not_speech(rng)
    for name, x in sounds.items():
        reply = json.loads(post(hear, pcm(x))[0])
        if not reply["noSpeech"]:
            invented += 1
            print(f"  {name}: heard {reply['text']!r} ({reply['confidence']})")
    print(f"  {len(sounds) - invented} of {len(sounds)} rightly ignored")
    print(f"Took {time.perf_counter() - began:.0f} s.")


if __name__ == "__main__":
    main()
