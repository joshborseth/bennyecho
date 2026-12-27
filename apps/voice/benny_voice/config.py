"""Settings, all from the environment. The defaults are the ones measured on Josh's dev box."""

import os
import platform
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

HOST = os.environ.get("BENNY_VOICE_HOST", "127.0.0.1")
PORT = int(os.environ.get("BENNY_VOICE_PORT", "5211"))
MODELS = Path(os.environ.get("BENNY_VOICE_MODELS", ROOT / "models"))
VOICE = os.environ.get("BENNY_VOICE_NAME", "am_fenrir")
SPEED = float(os.environ.get("BENNY_VOICE_SPEED", "1.0"))
# OpenVINO is about a third faster on Josh's dev box. On ARM (a Mac) it returns broken audio, so not there.
TTS_ENGINE = os.environ.get("BENNY_VOICE_TTS_ENGINE") or (
    "openvino" if platform.machine() in ("x86_64", "AMD64") else "onnxruntime"
)
TTS_THREADS = int(os.environ.get("BENNY_VOICE_TTS_THREADS", "10"))
STT_THREADS = int(os.environ.get("BENNY_VOICE_STT_THREADS", "6"))
# Words he should always be ready to hear. Each request can add more.
VOCABULARY = [
    w.strip()
    for w in os.environ.get("BENNY_VOICE_VOCABULARY", "Benny,Joshify,T3 Code").split(",")
    if w.strip()
]
