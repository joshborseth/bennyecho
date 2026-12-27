"""The cat sounds that ship with him."""

from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from benny_voice.audio import db, loud_rms

HOME = Path(__file__).resolve().parent.parent / "sounds"
CALLS = sorted(p for p in HOME.glob("*.wav") if p.stem != "purr")


def test_several_of_each():
    for kind in ("meow", "chirp", "trill"):
        assert len(list(HOME.glob(f"{kind}-*.wav"))) >= 3


def test_every_file_has_a_source():
    listed = (HOME / "SOURCES.md").read_text("utf-8")
    for path in HOME.glob("*.wav"):
        row = next(line for line in listed.splitlines() if f"`{path.name}`" in line)
        assert "https://" in row and "CC0" in row


@pytest.mark.parametrize("path", CALLS, ids=lambda p: p.stem)
def test_calls_are_short_level_and_trimmed(path):
    x, rate = sf.read(path)
    assert x.ndim == 1 and rate == 48_000
    assert 0.1 < len(x) / rate < 1.6
    assert np.abs(x).max() < 0.86
    assert -26 < db(loud_rms(x, rate)) < -19
    loud = np.flatnonzero(np.abs(x) > np.abs(x).max() * 0.05)
    assert loud[0] < 0.1 * rate and len(x) - loud[-1] < 0.15 * rate
    assert abs(x[0]) < 0.01 and abs(x[-1]) < 0.01


def test_purr_has_no_seam():
    x, rate = sf.read(HOME / "purr.wav")
    assert 4 < len(x) / rate < 9
    twice = np.concatenate([x, x])
    # No click: the step across the join is an ordinary step.
    assert abs(x[0] - x[-1]) <= np.percentile(np.abs(np.diff(x)), 99.5)
    # No bump or dip: through the blend and the join, loudness moves no more than it does elsewhere.
    size, hop = rate // 20, rate // 40
    levels = np.array([db(np.sqrt((twice[i : i + size] ** 2).mean())) for i in range(0, len(twice) - size, hop)])
    change = np.abs(np.diff(levels))
    join = len(x) // hop
    around = change[join - 14 : join + 4]
    assert around.max() <= np.percentile(change, 98)
    assert np.median(around) <= np.median(change) * 1.5
