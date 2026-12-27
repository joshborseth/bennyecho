"""Rebuild sounds/ from the original recordings: cut, trim, level, and loop the purr.

    uv run python scripts/make_sounds.py

Recordings are downloaded one at a time to .work/. Where each one came from is in sounds/SOURCES.md.
"""

import hashlib
import io
import sys
import time
import urllib.request
from pathlib import Path

import numpy as np
import soundfile as sf
import soxr

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from benny_voice.audio import level

RATE = 48_000
CALL_DB = -20.0  # the same loudness as his speaking voice
PURR_DB = -26.0
PREVIEW = "https://cdn.freesound.org/previews/"

# name: (recording, start, end) in seconds. Ends are generous; silence is trimmed below.
CUTS = {
    "meow-1": ("728/728095_12846320", 1.70, 2.45),
    "meow-2": ("728/728095_12846320", 3.38, 4.25),
    "meow-3": ("412/412017_3652520", 0.05, 0.98),
    "meow-4": ("110/110011_1537422", 0.12, 1.30),
    "meow-5": ("763/763906_13111422", 0.75, 1.65),
    "chirp-1": ("451/451250_7758073", 0.52, 1.05),
    "chirp-2": ("451/451250_7758073", 2.73, 3.00),
    "chirp-3": ("451/451250_7758073", 6.47, 6.80),
    "chirp-4": ("634/634174_10382509", 0.24, 0.80),
    "trill-1": ("200/200336_3159560", 3.40, 4.25),
    "trill-2": ("200/200336_3159560", 5.10, 5.90),
    "trill-3": ("200/200336_3159560", 7.68, 8.42),
    "trill-4": ("200/200336_3159560", 9.83, 10.35),
}
PURR = "656/656500_6497685"
SHA256 = {
    "728/728095_12846320": "750cc8dc6b1dc3947381bc06fcb2422e74b75d5583634dee77a827e771372beb",
    "412/412017_3652520": "f03862bbf71599e324b4091381acb34915f38fb459f0a3ae62413bd05c6ee4b5",
    "110/110011_1537422": "2890268279c76f06dc0b7c2b59313becf63a152a1addcede5ee5161cee9eb45a",
    "763/763906_13111422": "59fb080659e88f5d96c4034bd0e967745aefd981efa9b653ec0d6fc8154ccae8",
    "451/451250_7758073": "be493a43c91b5078eeaf8d08010382e7dec64e2d96197132bf2c26af048c6ab4",
    "634/634174_10382509": "3472922086dc9b3663aa4177b95b8ad8b87c5e6d3678549ef279d4b27e08d719",
    "200/200336_3159560": "401355c3e44161e51cc3dc3fccc3a1d9eef0573f3bda0085857d3f4278e4928e",
    "656/656500_6497685": "a38f51e42f23ac30aaf6e0414197597766b2a94dc43acfcca7fe85875c812d58",
}


def recording(key: str) -> np.ndarray:
    work = ROOT / ".work"
    work.mkdir(exist_ok=True)
    path = work / (key.split("/")[1] + "-hq.mp3")
    if not path.exists():
        asked = urllib.request.Request(f"{PREVIEW}{key}-hq.mp3", headers={"User-Agent": "Mozilla/5.0"})
        path.write_bytes(urllib.request.urlopen(asked, timeout=30).read())
        time.sleep(1)
    body = path.read_bytes()
    found = hashlib.sha256(body).hexdigest()
    if SHA256.get(key) != found:
        raise SystemExit(f"{key}: checksum is {found}, not the file these cuts were made from")
    samples, rate = sf.read(io.BytesIO(body), always_2d=True)
    return soxr.resample(samples.mean(axis=1), rate, RATE)


def clean(x: np.ndarray, low: float) -> np.ndarray:
    """Remove rumble below `low` Hz with a gentle slope."""
    f = np.fft.rfftfreq(len(x), 1 / RATE)
    return np.fft.irfft(np.fft.rfft(x) * (1 / (1 + (low / np.maximum(f, 1e-3)) ** 4)), len(x))


def envelope(x: np.ndarray, seconds: float) -> np.ndarray:
    n = int(seconds * RATE)
    return np.sqrt(np.convolve(x**2, np.ones(n) / n, "same") + 1e-12)


def trim(x: np.ndarray) -> np.ndarray:
    env = envelope(x, 0.01)
    on = np.flatnonzero(env > env.max() * 10 ** (-30 / 20))
    start, end = max(0, on[0] - int(0.01 * RATE)), min(len(x), on[-1] + int(0.04 * RATE))
    x = x[start:end].copy()
    fade_in, fade_out = int(0.005 * RATE), int(0.04 * RATE)
    x[:fade_in] *= np.linspace(0, 1, fade_in)
    x[-fade_out:] *= np.linspace(1, 0, fade_out) ** 2
    return x


def loop(x: np.ndarray, shortest: float = 5.0, longest: float = 8.0, fade: float = 0.3) -> np.ndarray:
    """Find two places that sound alike, then blend one into the other, pulse on pulse."""
    n, step = int(fade * RATE), int(0.02 * RATE)
    slow = np.log(envelope(x, 0.12))
    # Join in the middle of a breath, where the loudness is steady, not where one ends.
    wide = int(0.15 * RATE)
    steady = np.array([np.ptp(slow[max(0, i - wide) : i + wide : 480]) for i in range(0, len(x), step)])
    calm = steady <= np.percentile(steady, 40)
    best = (-np.inf, 0, 0)
    for start in range(n // step * step + step, len(x) - int(shortest * RATE) - n, step):
        if not calm[start // step]:
            continue
        head = x[start - n : start]
        for end in range(start + int(shortest * RATE), min(len(x), start + int(longest * RATE)), step):
            if np.abs(slow[start - n : start : step] - slow[end - n : end : step]).mean() > 0.25:
                continue
            # Slide a little to line the purr's pulses up.
            tail = x[end - n - step : end]
            match = np.correlate(tail[::16], head[::16], "valid")
            slide = int(match.argmax()) * 16
            piece = tail[slide : slide + n]
            score = float(piece @ head / np.sqrt((piece @ piece) * (head @ head)))
            if score > best[0]:
                best = (score, start, end - step + slide)
    score, start, end = best
    if not np.isfinite(score):
        raise SystemExit("no place in this purr loops cleanly")
    out = x[start:end].copy()
    t = np.linspace(0, 1, n)
    # Alike signals need a fade whose gains add up to the same power at that likeness.
    a, b = 1 - t, t
    norm = np.sqrt(a**2 + b**2 + 2 * a * b * max(0.0, score))
    out[-n:] = (x[end - n : end] * a + x[start - n : start] * b) / norm
    print(f"purr: {len(out) / RATE:.2f} s loop, ends match {score:.2f}")
    return out


def main() -> None:
    out = ROOT / "sounds"
    for name, (key, start, end) in CUTS.items():
        x = clean(recording(key), 120)[int(start * RATE) : int(end * RATE)]
        x = level(trim(x), RATE, CALL_DB)
        sf.write(out / f"{name}.wav", x, RATE, subtype="PCM_16")
        print(f"{name}: {len(x) / RATE:.2f} s")
    sf.write(out / "purr.wav", level(loop(clean(recording(PURR), 35)), RATE, PURR_DB), RATE, subtype="PCM_16")


if __name__ == "__main__":
    main()
