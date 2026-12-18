"""A run reads the local dense track at most once (CF-700).

highlight_mode="plays" reads it in the highlight stage and condense_mode="arcs"
in the condense stage. Tracking a game on the worker's CPU is minutes, so the
second reader must reuse the first one's result, and a failure must not be paid
for twice either: the second reader gets the first one's error at once.
"""
from pathlib import Path

import pytest

pytest.importorskip("celery")

# App first: it is what puts `ml` on sys.path (see test_ball_cache_key.py).
from app.workers import tasks  # noqa: E402


def test_the_second_reader_reuses_the_first_readers_track(monkeypatch):
    calls = []

    def fake(*args):
        calls.append(args)
        return "flights", [(1.0, 5.0)]

    monkeypatch.setattr(tasks, "_arc_rallies_uncached", fake)
    memo: dict = {}
    first = tasks._arc_rallies(Path("v.mp4"), Path("."), "md5", None, memo)
    second = tasks._arc_rallies(Path("v.mp4"), Path("."), "md5", None, memo)
    assert first == second == ("flights", [(1.0, 5.0)])
    assert len(calls) == 1


def test_a_failure_is_not_paid_for_twice(monkeypatch):
    calls = []

    def boom(*args):
        calls.append(args)
        raise ImportError("no onnxruntime")

    monkeypatch.setattr(tasks, "_arc_rallies_uncached", boom)
    memo: dict = {}
    with pytest.raises(ImportError):
        tasks._arc_rallies(Path("v.mp4"), Path("."), "md5", None, memo)
    with pytest.raises(RuntimeError, match="no onnxruntime"):
        tasks._arc_rallies(Path("v.mp4"), Path("."), "md5", None, memo)
    assert len(calls) == 1


def test_without_a_memo_every_call_tracks(monkeypatch):
    calls = []
    monkeypatch.setattr(tasks, "_arc_rallies_uncached", lambda *a: calls.append(a) or ("f", []))
    tasks._arc_rallies(Path("v.mp4"), Path("."), "md5", None)
    tasks._arc_rallies(Path("v.mp4"), Path("."), "md5", None)
    assert len(calls) == 2
