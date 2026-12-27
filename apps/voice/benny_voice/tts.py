"""Benny's speaking voice: Kokoro on the CPU."""

import contextlib
import ctypes
import logging
import sys
import threading
from collections import OrderedDict
from pathlib import Path

import numpy as np
import onnxruntime as ort
from kokoro_onnx import Kokoro

from .audio import level

log = logging.getLogger("benny.voice")
RATE = 24_000
CACHE_ENTRIES = 64
CACHE_MAX_CHARS = 80


def give_back_memory() -> None:
    """glibc holds on to what each new sentence length used. Hand it back."""
    if sys.platform == "linux":
        with contextlib.suppress(OSError, AttributeError):
            ctypes.CDLL("libc.so.6").malloc_trim(0)


class OpenVinoSession:
    """Stands in for the ONNX Runtime session kokoro-onnx expects, but runs on OpenVINO."""

    def __init__(self, path: Path, threads: int):
        import openvino

        described = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
        self._model_path = str(path)
        self._about = described.get_modelmeta(), described.get_inputs(), described.get_outputs()
        del described
        settings = {
            "INFERENCE_NUM_THREADS": threads,
            "PERFORMANCE_HINT": "LATENCY",
            # Pinned threads fight over the same cores as anything else that is busy.
            "ENABLE_CPU_PINNING": False,
            # Nearly every sentence is a new length, so remembering old ones only costs memory.
            "CPU_RUNTIME_CACHE_CAPACITY": 0,
            # The prepared model, kept on disk. Loads faster and saves about 1 GB of memory.
            "CACHE_DIR": str(path.parent / "openvino-cache"),
        }
        model = openvino.Core().compile_model(str(path), "CPU", settings)
        self._request = model.create_infer_request()

    def get_modelmeta(self):
        return self._about[0]

    def get_inputs(self):
        return self._about[1]

    def get_outputs(self):
        return self._about[2]

    def get_providers(self):
        return ["CPUExecutionProvider"]

    def run(self, _names, feed):
        results = self._request.infer(feed)
        return [np.array(results[i]) for i in range(len(self._about[2]))]


def open_session(path: Path, threads: int, engine: str):
    if engine == "openvino":
        return OpenVinoSession(path, threads)
    if engine != "onnxruntime":
        raise ValueError(f"unknown speech engine {engine!r}")
    options = ort.SessionOptions()
    options.intra_op_num_threads = threads
    return ort.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])


def sounds_right(samples: np.ndarray, words: str) -> bool:
    """Catch an engine that returns nothing, noise values, or far too little for the words."""
    long_enough = len(samples) >= 0.015 * RATE * len(words)
    return long_enough and bool(np.isfinite(samples).all()) and float(np.abs(samples).max(initial=0)) > 0.01


class CouldNotSpeak(RuntimeError):
    pass


class Speaker:
    def __init__(self, models: Path, voice: str, threads: int, engine: str):
        self._models, self._threads, self.voice = models, threads, voice
        self._use(engine)
        if voice not in self._kokoro.get_voices():
            raise ValueError(f"Kokoro has no voice called {voice!r}")
        self._lang = "en-gb" if voice.startswith("b") else "en-us"
        self._lock = threading.Lock()
        # "Sure." and "Done." come up all day. Memory only, short lines only.
        self._cache: OrderedDict[tuple[str, float], np.ndarray] = OrderedDict()
        self.speak("Good morning, Josh. I am awake.")

    def _use(self, engine: str) -> None:
        session = open_session(self._models / "kokoro-v1.0.onnx", self._threads, engine)
        self._kokoro = Kokoro.from_session(session, str(self._models / "voices-v1.0.bin"))
        self.engine = engine

    def _create(self, words: str, speed: float) -> np.ndarray:
        samples, _ = self._kokoro.create(words, voice=self.voice, speed=speed, lang=self._lang)
        return np.asarray(samples, dtype=np.float32)

    def speak(self, words: str, speed: float = 1.0) -> np.ndarray:
        """`words` must already be speakable text."""
        key = (words, speed)
        with self._lock:
            if key in self._cache:
                self._cache.move_to_end(key)
                return self._cache[key]
            samples = self._create(words, speed)
            if not sounds_right(samples, words) and self.engine != "onnxruntime":
                log.warning("%s produced bad audio, so switching to onnxruntime", self.engine)
                self._use("onnxruntime")
                samples = self._create(words, speed)
            if not sounds_right(samples, words):
                raise CouldNotSpeak("the voice produced no usable audio")
            samples = level(samples, RATE)
            give_back_memory()
            if len(words) <= CACHE_MAX_CHARS:
                self._cache[key] = samples
                if len(self._cache) > CACHE_ENTRIES:
                    self._cache.popitem(last=False)
            return samples
