"""What was said: Silero decides whether anyone spoke, Parakeet writes it down."""

import re
import tempfile
import threading
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import onnxruntime as ort
import sherpa_onnx

from .audio import STT_RATE, loud_rms

WINDOW = 512
CONTEXT = 64
SPEECH_PROBABILITY = 0.5
MIN_SPEECH_SECONDS = 0.10
PAD_SECONDS = 0.35
MAX_HINTS = 100


@dataclass
class Heard:
    text: str
    confidence: float
    noSpeech: bool


NOTHING = Heard("", 0.0, True)


class SpeechGate:
    """Silero VAD. Returns the chance of speech for each 32 ms window."""

    def __init__(self, path: Path):
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        self._session = ort.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])

    def probabilities(self, samples: np.ndarray) -> np.ndarray:
        state = np.zeros((2, 1, 128), np.float32)
        padded = np.pad(samples, (CONTEXT, -len(samples) % WINDOW)).astype(np.float32)
        rate = np.array(STT_RATE, np.int64)
        out = []
        for start in range(0, len(padded) - CONTEXT, WINDOW):
            chunk = padded[start : start + CONTEXT + WINDOW][None]
            chance, state = self._session.run(None, {"input": chunk, "state": state, "sr": rate})
            out.append(float(chance[0, 0]))
        return np.array(out)

    def speech(self, samples: np.ndarray) -> tuple[int, int] | None:
        """First and last sample of speech, with some room either side."""
        spoken = np.flatnonzero(self.probabilities(samples) >= SPEECH_PROBABILITY)
        if len(spoken) * WINDOW < MIN_SPEECH_SECONDS * STT_RATE:
            return None
        pad = int(PAD_SECONDS * STT_RATE)
        return max(0, spoken[0] * WINDOW - pad), min(len(samples), (spoken[-1] + 1) * WINDOW + pad)


class Listener:
    def __init__(self, models: Path, vocabulary: list[str], threads: int, hint_score: float = 2.0):
        home = models / "parakeet-tdt-0.6b-v2-int8"
        self._gate = SpeechGate(models / "silero_vad.onnx")
        self._vocabulary = clean_hints(vocabulary)
        self._lock = threading.Lock()
        # sherpa wants the sentencepiece vocabulary with scores. NeMo numbers pieces in merge
        # order, so the piece number is the score.
        with tempfile.TemporaryDirectory() as folder:
            scores = Path(folder) / "bpe.vocab"
            hints = Path(folder) / "hints.txt"
            pieces = [line.rsplit(" ", 1) for line in (home / "tokens.txt").read_text("utf-8").splitlines()]
            scores.write_text("".join(f"{p}\t-{i}\n" for p, i in pieces), "utf-8")
            hints.write_text("\n".join(self._vocabulary) + "\n", "utf-8")
            self._model = sherpa_onnx.OfflineRecognizer.from_transducer(
                str(home / "encoder.int8.onnx"),
                str(home / "decoder.int8.onnx"),
                str(home / "joiner.int8.onnx"),
                str(home / "tokens.txt"),
                num_threads=threads,
                model_type="nemo_transducer",
                decoding_method="modified_beam_search",
                hotwords_file=str(hints),
                hotwords_score=hint_score,
                modeling_unit="bpe",
                bpe_vocab=str(scores),
            )
        self._recognise(np.zeros(STT_RATE * 2, np.float32), [])

    def _recognise(self, samples: np.ndarray, hints: list[str]) -> tuple[str, float]:
        with self._lock:
            stream = self._model.create_stream(hotwords="/".join(hints)) if hints else self._model.create_stream()
            stream.accept_waveform(STT_RATE, samples)
            self._model.decode_stream(stream)
            result = stream.result
        chances = result.ys_log_probs
        return result.text.strip(), float(np.exp(np.mean(chances))) if len(chances) else 0.0

    def hear(self, samples: np.ndarray, hints: list[str] | None = None) -> Heard:
        span = self._gate.speech(quiet_to_normal(samples))
        if span is None:
            return NOTHING
        extra = [h for h in clean_hints(hints or []) if h not in self._vocabulary]
        text, confidence = self._recognise(quiet_to_normal(samples[span[0] : span[1]]), extra)
        if not re.search(r"\w", text):
            return NOTHING
        return Heard(spell(text, self._vocabulary + extra), round(confidence, 3), False)


def quiet_to_normal(samples: np.ndarray) -> np.ndarray:
    """Lift someone speaking from across the room, but do not turn a silent room into a loud one."""
    loud = loud_rms(samples, STT_RATE) if len(samples) else 0.0
    peak = float(np.abs(samples).max(initial=0))
    if loud < 1e-4 or peak == 0:
        return samples
    return samples * min(max(1.0, 0.05 / loud), 10.0, max(1.0, 0.95 / peak))


def clean_hints(words: list[str]) -> list[str]:
    seen: dict[str, str] = {}
    for word in words[:MAX_HINTS]:
        word = re.sub(r"\s+", " ", re.sub(r"[^\w' -]", " ", word)).strip()[:60]
        if word:
            seen.setdefault(word.lower(), word)
    return list(seen.values())


def spell(text: str, vocabulary: list[str]) -> str:
    """Write known names the way Josh writes them: "t3 code" becomes "T3 Code"."""
    for word in vocabulary:
        pattern = r"[\s-]?".join(re.escape(part) for part in re.findall(r"[^\W\d]+|\d+", word))
        text = re.sub(rf"(?<!\w){pattern}(?!\w)", lambda _, word=word: word, text, flags=re.IGNORECASE)
    return text
