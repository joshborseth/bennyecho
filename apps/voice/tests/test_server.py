import io
import threading

import numpy as np
import pytest
import soundfile as sf
from starlette.testclient import TestClient

from benny_voice import config
from benny_voice.server import create_app
from benny_voice.stt import Heard
from benny_voice.tts import CouldNotSpeak


class FakeSpeaker:
    voice, engine = "am_fenrir", "fake"

    def speak(self, words, speed=1.0):
        self.words = words
        return np.sin(np.arange(12_000) / 20).astype(np.float32) * 0.3


class FakeListener:
    def hear(self, samples, hints=None):
        self.samples, self.hints = samples, hints
        return Heard("Hey Benny", 0.9, False)


@pytest.fixture
def parts():
    speaker, listener = FakeSpeaker(), FakeListener()
    with TestClient(create_app(speaker, listener)) as client:
        yield client, speaker, listener


def test_local_only_by_default():
    assert (config.HOST, config.PORT) == ("127.0.0.1", 5211)


def test_health(parts):
    assert parts[0].get("/health").json() == {"ok": True, "voice": "am_fenrir", "engine": "fake"}


@pytest.mark.parametrize(("kind", "mime", "start"), [("wav", "audio/wav", b"RIFF"), ("mp3", "audio/mpeg", None)])
def test_speak(parts, kind, mime, start):
    client, speaker, _ = parts
    reply = client.post("/speak", json={"text": "**3** cats 😺", "format": kind})
    assert reply.status_code == 200 and reply.headers["content-type"] == mime
    assert speaker.words == "three cats"
    samples, rate = sf.read(io.BytesIO(reply.content))
    assert rate == 24_000 and len(samples) >= 12_000
    if start:
        assert reply.content.startswith(start)


def test_silence_is_never_passed_off_as_speech():
    class Broken(FakeSpeaker):
        def speak(self, words, speed=1.0):
            raise CouldNotSpeak("the voice produced no usable audio")

    with TestClient(create_app(Broken(), FakeListener())) as client:
        reply = client.post("/speak", json={"text": "hi"})
    assert reply.status_code == 500 and reply.json()["error"]


def test_nothing_to_say(parts):
    assert parts[0].post("/speak", json={"text": "🎉"}).status_code == 204


@pytest.mark.parametrize(
    ("body", "status"),
    [(b"nope", 400), (b"[]", 400), (b'{"text": 4}', 400), (b'{"text":"a","format":"exe"}', 400),
     (b'{"text":"' + b"a" * 3000 + b'"}', 413)],
)
def test_speak_refuses(parts, body, status):
    reply = parts[0].post("/speak", content=body)
    assert reply.status_code == status and reply.json()["error"]


def test_transcribe_pcm_and_hints(parts):
    client, _, listener = parts
    pcm = (np.ones(16_000) * 8192).astype("<i2").tobytes()
    reply = client.post("/transcribe?hint=Fleetwood Mac,Queen&hint=Josh", content=pcm)
    assert reply.json() == {"text": "Hey Benny", "confidence": 0.9, "noSpeech": False}
    assert listener.hints == ["Fleetwood Mac", "Queen", "Josh"]
    assert len(listener.samples) == 16_000 and abs(listener.samples[0] - 0.25) < 1e-6


def test_transcribe_wav_is_resampled(parts):
    client, _, listener = parts
    body = io.BytesIO()
    sf.write(body, np.zeros((48_000, 2)), 48_000, format="WAV")
    assert client.post("/transcribe", content=body.getvalue()).status_code == 200
    assert len(listener.samples) == 16_000


def test_transcribe_refuses(parts):
    client = parts[0]
    assert client.post("/transcribe", content=b"abc").status_code == 400
    assert client.post("/transcribe", content=b"RIFF0000WAVEjunk").status_code == 400
    assert client.post("/transcribe", content=bytes(61 * 32_000)).status_code == 413
    assert client.post("/transcribe", content=bytes(4_100_000)).status_code == 413


def test_health_answers_while_speaking():
    gate = threading.Event()

    class Slow(FakeSpeaker):
        def speak(self, words, speed=1.0):
            gate.wait(5)
            return super().speak(words)

    with TestClient(create_app(Slow(), FakeListener())) as client:
        talking = threading.Thread(target=client.post, args=("/speak",), kwargs={"json": {"text": "hi"}})
        talking.start()
        assert client.get("/health").status_code == 200
        assert talking.is_alive()
        gate.set()
        talking.join(5)
