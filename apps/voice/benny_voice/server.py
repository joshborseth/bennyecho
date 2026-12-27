"""The HTTP side. Only the hub talks to this, over localhost."""

import json
import logging
import re
import time
from contextlib import asynccontextmanager

from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from . import config
from .audio import STT_RATE, BadAudio, encode, read_speech
from .text import speakable
from .tts import CouldNotSpeak, Speaker

log = logging.getLogger("benny.voice")
MAX_TEXT = 2_000
MAX_BODY = 4_000_000
MAX_SECONDS = 60
TYPES = {"wav": "audio/wav", "mp3": "audio/mpeg"}


class Refused(Exception):
    def __init__(self, status: int, message: str):
        self.status, self.message = status, message


async def body_of(request: Request) -> bytes:
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_BODY:
            raise Refused(413, "too much data")
    return bytes(data)


async def speak(request: Request) -> Response:
    try:
        asked = json.loads(await body_of(request))
        text = asked["text"]
        if not isinstance(text, str):
            raise TypeError
    except (ValueError, KeyError, TypeError):
        raise Refused(400, 'send JSON like {"text": "Hello"}') from None
    kind = asked.get("format", "wav")
    if kind not in TYPES:
        raise Refused(400, "format must be wav or mp3")
    if len(text) > MAX_TEXT:
        raise Refused(413, f"at most {MAX_TEXT} characters at a time")
    words = speakable(text)
    if not words:  # only emoji or markup: nothing to say is not an error
        return Response(status_code=204)
    started = time.perf_counter()
    try:
        samples = await run_in_threadpool(request.app.state.speaker.speak, words, config.SPEED)
    except CouldNotSpeak as error:
        raise Refused(500, str(error)) from error
    sound = await run_in_threadpool(encode, samples, 24_000, kind)
    took = (time.perf_counter() - started) * 1000
    # Lengths and timings only. What was said stays out of the logs.
    log.info("spoke %d characters, %.1f s of audio, in %.0f ms", len(words), len(samples) / 24_000, took)
    return Response(sound, media_type=TYPES[kind], headers={"Server-Timing": f"speak;dur={took:.0f}"})


async def transcribe(request: Request) -> Response:
    try:
        samples = read_speech(await body_of(request))
    except BadAudio as error:
        raise Refused(400, str(error)) from error
    if len(samples) > MAX_SECONDS * STT_RATE:
        raise Refused(413, f"at most {MAX_SECONDS} seconds at a time")
    hints = [h for value in request.query_params.getlist("hint") for h in re.split(r"[,\n]", value)]
    started = time.perf_counter()
    heard = await run_in_threadpool(request.app.state.listener.hear, samples, hints)
    took = (time.perf_counter() - started) * 1000
    log.info("heard %.1f s, speech=%s, in %.0f ms", len(samples) / STT_RATE, not heard.noSpeech, took)
    return JSONResponse(vars(heard), headers={"Server-Timing": f"transcribe;dur={took:.0f}"})


async def health(request: Request) -> Response:
    return JSONResponse({"ok": True, "voice": request.app.state.speaker.voice, "engine": request.app.state.speaker.engine})


async def refused(_: Request, error: Exception) -> Response:
    assert isinstance(error, Refused)
    return JSONResponse({"error": error.message}, status_code=error.status)


def create_app(speaker=None, listener=None) -> Starlette:
    @asynccontextmanager
    async def life(app: Starlette):
        # Both models load before the port opens, so a healthy answer means ready.
        if speaker is None:
            app.state.speaker = Speaker(config.MODELS, config.VOICE, config.TTS_THREADS, config.TTS_ENGINE)
        else:
            app.state.speaker = speaker
        if listener is None:
            from .stt import Listener

            app.state.listener = Listener(config.MODELS, config.VOCABULARY, config.STT_THREADS)
        else:
            app.state.listener = listener
        log.info("ready")
        yield

    return Starlette(
        routes=[
            Route("/speak", speak, methods=["POST"]),
            Route("/transcribe", transcribe, methods=["POST"]),
            Route("/health", health),
        ],
        exception_handlers={Refused: refused},
        lifespan=life,
    )
