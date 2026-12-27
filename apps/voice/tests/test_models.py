"""The real models, on generated sound only. Skipped until scripts/fetch_models.py has run."""

import platform

import numpy as np
import pytest
import soxr

from benny_voice import config
from benny_voice.stt import Listener, clean_hints, spell
from benny_voice.text import speakable
from benny_voice.tts import RATE, Speaker, sounds_right

have_models = (config.MODELS / "silero_vad.onnx").exists() and (config.MODELS / "kokoro-v1.0.onnx").exists()
needs_models = pytest.mark.skipif(not have_models, reason="models are not downloaded")


@pytest.fixture(scope="module")
def listener():
    return Listener(config.MODELS, config.VOCABULARY, 4)


ENGINES = ["openvino", "onnxruntime"] if platform.machine() in ("x86_64", "AMD64") else ["onnxruntime"]


@pytest.fixture(scope="module", params=ENGINES)
def speaker(request):
    return Speaker(config.MODELS, config.VOICE, 6, request.param)


def test_spelling():
    assert spell("open t3 code and joshify, benny", ["T3 Code", "Joshify", "Benny"]) == "open T3 Code and Joshify, Benny"
    assert spell("T-3 code", ["T3 Code"]) == "T3 Code"
    assert spell("the bennyish one", ["Benny"]) == "the bennyish one"


def test_hints_are_made_safe():
    assert clean_hints(["Queen", "queen", " ", "AC/DC", "<b>", "x" * 500]) == ["Queen", "AC DC", "b", "x" * 60]
    assert len(clean_hints([str(i) for i in range(900)])) == 100


@needs_models
@pytest.mark.parametrize("text", ["Hey Benny, what time is it?", "Your timer has 10 minutes left.", "No, cancel that."])
def test_what_he_says_can_be_heard(speaker, listener, text):
    said = speaker.speak(speakable(text))
    heard = listener.hear(soxr.resample(said, RATE, 16_000))
    assert not heard.noSpeech and heard.confidence > 0.5
    simple = lambda t: "".join(c for c in t.lower().replace("ten", "10") if c.isalnum())
    assert simple(heard.text) == simple(text)


def test_bad_audio_is_noticed():
    good = np.sin(np.arange(RATE) / 20).astype(np.float32) * 0.3
    assert sounds_right(good, "Good morning.")
    for bad in (good[:0], good[:1000], good * 0, good * np.nan):
        assert not sounds_right(bad, "Good morning.")


@needs_models
def test_he_still_speaks_when_the_fast_engine_breaks():
    speaker = Speaker(config.MODELS, config.VOICE, 6, "onnxruntime")
    speaker.engine = "openvino"
    speaker._kokoro.create = lambda *_, **__: (np.zeros(0, np.float32), RATE)
    assert len(speaker.speak("Nothing needs you right now.")) > RATE
    assert speaker.engine == "onnxruntime"


@needs_models
def test_hints_reach_the_listener(speaker, listener):
    said = soxr.resample(speaker.speak("Play Bohemian Rhapsody."), RATE, 16_000)
    assert "Bohemian Rhapsody" in listener.hear(said, ["Bohemian Rhapsody"]).text


@needs_models
@pytest.mark.parametrize("kind", ["nothing", "one sample", "silence", "hiss", "loud hiss", "hum", "clipped"])
def test_no_words_from_no_speech(listener, kind):
    rng, t = np.random.default_rng(1), np.arange(32_000)
    sound = {
        "nothing": np.zeros(0), "one sample": np.ones(1), "silence": np.zeros(32_000),
        "hiss": rng.standard_normal(32_000) * 0.003, "loud hiss": rng.standard_normal(32_000) * 0.2,
        "hum": np.sin(t * 2 * np.pi * 60 / 16_000) * 0.1, "clipped": np.ones(32_000),
    }[kind].astype(np.float32)
    heard = listener.hear(sound)
    assert (heard.text, heard.noSpeech, heard.confidence) == ("", True, 0.0)
