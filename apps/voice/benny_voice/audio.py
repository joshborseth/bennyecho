"""Reading, writing and levelling audio."""

import io

import numpy as np
import soundfile as sf
import soxr

STT_RATE = 16_000
SPEECH_RMS_DB = -20.0
PEAK_DB = -1.5


class BadAudio(ValueError):
    pass


def db(value: float) -> float:
    return 20 * float(np.log10(max(value, 1e-9)))


def read_speech(body: bytes) -> np.ndarray:
    """16 kHz mono float32 from a WAV file, or from bare s16le PCM."""
    if body[:4] == b"RIFF" and body[8:12] == b"WAVE":
        try:
            samples, rate = sf.read(io.BytesIO(body), dtype="float32", always_2d=True)
        except (sf.LibsndfileError, RuntimeError) as error:
            raise BadAudio(f"unreadable WAV: {error}") from error
        mono = samples.mean(axis=1)
        return mono if rate == STT_RATE else soxr.resample(mono, rate, STT_RATE).astype(np.float32)
    if len(body) % 2:
        raise BadAudio("PCM must be 16-bit, but the body has an odd number of bytes")
    return np.frombuffer(body, dtype="<i2").astype(np.float32) / 32768


def loud_rms(samples: np.ndarray, rate: int) -> float:
    """RMS of the parts that are actually sounding, so pauses do not count as quiet."""
    size = max(1, rate // 50)
    frames = samples[: len(samples) // size * size].reshape(-1, size)
    if not len(frames):
        frames = samples.reshape(1, -1)
    power = (frames.astype(np.float64) ** 2).mean(axis=1)
    return float(np.sqrt(power[power >= power.max() * 0.01].mean()))


def level(samples: np.ndarray, rate: int, target_db: float = SPEECH_RMS_DB) -> np.ndarray:
    """Bring to one loudness without ever clipping."""
    peak = float(np.abs(samples).max(initial=0))
    if peak < 1e-5:
        return samples
    gain = 10 ** ((target_db - db(loud_rms(samples, rate))) / 20)
    return samples * min(gain, 10 ** (PEAK_DB / 20) / peak)


def encode(samples: np.ndarray, rate: int, kind: str = "wav") -> bytes:
    out = io.BytesIO()
    if kind == "mp3":
        sf.write(out, samples, rate, format="MP3", subtype="MPEG_LAYER_III")
    else:
        sf.write(out, samples, rate, format="WAV", subtype="PCM_16")
    return out.getvalue()
