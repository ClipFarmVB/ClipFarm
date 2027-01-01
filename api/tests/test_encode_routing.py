"""CF-691: clips and the condensed video encode on Modal, and still get made
without it.

These pin the routing and the rows, with `modal`, R2 and the local encoder
faked. The ffmpeg command lines live in ml/pipeline/clip.py, tested in ml/tests.
"""
import sys
import types
import uuid
from pathlib import Path

import pytest

from app.workers import encode
from app.workers.progress import compute_stage_spans

GID = uuid.uuid4()
DETS = [
    {"start": 10.0 * i, "end": 10.0 * i + 6, "action": "spike", "confidence": 0.5 + i / 10,
     "highlight_score": 0.4, "labels": ["x"]}
    for i in range(3)
]


@pytest.fixture
def world(monkeypatch):
    w = types.SimpleNamespace(uploads=[], local=[], cut=None, condensed=None, names=[])

    monkeypatch.setattr(encode.s3, "presign_url", lambda key, expires_in: f"get:{key}")
    monkeypatch.setattr(encode.s3, "presign_put", lambda key, ctype, ttl: f"put:{key}:{ctype}")
    monkeypatch.setattr(encode.s3, "public_url", lambda key: f"https://r2/{key}")

    def upload_file(path, key, ctype):
        w.uploads.append(key)
        return f"https://r2/{key}"
    monkeypatch.setattr(encode.s3, "upload_file", upload_file)

    def from_name(app, name):
        w.names.append((app, name))
        if name == "cut_clip":
            return types.SimpleNamespace(starmap=lambda jobs, **kw: w.cut(jobs))
        return types.SimpleNamespace(remote=lambda *a: w.condensed(*a))
    modal = types.ModuleType("modal")
    modal.Function = types.SimpleNamespace(from_name=from_name)
    monkeypatch.setitem(sys.modules, "modal", modal)

    clip = types.ModuleType("ml.pipeline.clip")

    def generate_clips(video, dets, tmp, on_progress=None, threads=2):
        w.local.append([d["start"] for d in dets])
        on_progress(1.0)
        return [{**d, "clip_path": "c.mp4", "thumb_path": "t.jpg"} for d in dets]

    def generate_condensed_video(video, windows, tmp, on_progress=None, threads=2):
        w.local.append(windows)
        return Path("condensed.mp4"), 42.0
    clip.generate_clips = generate_clips
    clip.generate_condensed_video = generate_condensed_video
    pipeline = types.ModuleType("ml.pipeline")
    pipeline.clip = clip
    ml = types.ModuleType("ml")
    ml.pipeline = pipeline
    for name, mod in (("ml", ml), ("ml.pipeline", pipeline), ("ml.pipeline.clip", clip)):
        monkeypatch.setitem(sys.modules, name, mod)
    return w


def cut(use_modal=True, on_progress=None):
    return encode.cut_and_upload_clips(
        Path("game.mp4"), "raw/x.mp4", DETS, GID, Path("."),
        use_modal=use_modal, on_progress=on_progress,
    )


def condense(on_progress=None, use_modal=True):
    return encode.build_and_upload_condensed(
        Path("game.mp4"), "raw/x.mp4", [(0.0, 5.0), (9.0, 12.0)], GID, Path("."),
        use_modal=use_modal, on_progress=on_progress,
    )


def test_all_clips_from_modal_out_of_order(world):
    jobs_seen = []

    def run(jobs):
        jobs_seen.extend(jobs)
        for j in reversed(jobs):
            yield {"index": j[0], "thumb_ok": j[0] != 1}
    world.cut = run
    seen = []

    rows = cut(on_progress=seen.append)

    assert world.local == [] and world.uploads == []
    assert [r["start_time"] for r in rows] == [0.0, 10.0, 20.0]
    assert [r["confidence"] for r in rows] == [d["confidence"] for d in DETS]
    assert rows[1]["thumbnail_url"] is None and rows[0]["thumbnail_url"]
    assert seen == pytest.approx([1 / 3, 2 / 3, 1.0])
    # Each row points at the object its own job was told to write.
    for row, job in zip(rows, jobs_seen):
        assert job[4] == f"put:{row['clip_url'].removeprefix('https://r2/')}:video/mp4"


def test_a_clip_modal_fails_is_cut_here(world):
    world.cut = lambda jobs: iter([
        {"index": 0, "thumb_ok": True}, RuntimeError("boom"), {"index": 2, "thumb_ok": True},
    ])

    rows = cut()

    assert world.local == [[10.0]]
    assert [r["start_time"] for r in rows] == [0.0, 10.0, 20.0]


def test_modal_dying_midway_keeps_what_finished(world):
    def run(jobs):
        yield {"index": 2, "thumb_ok": True}
        raise ConnectionError("gone")
    world.cut = run
    seen = []

    rows = cut(on_progress=seen.append)

    assert world.local == [[0.0, 10.0]]
    assert len(rows) == 3
    # The local fallback's progress is rebased onto what Modal already covered.
    base = 1 / 3
    assert seen == pytest.approx([base, base + (1 - base) * 0.7, base + (1 - base) * 0.85, 1.0])


def test_flag_off_never_touches_modal(world):
    assert len(cut(use_modal=False)) == 3
    assert condense(use_modal=False)[1] == 42.0
    assert world.names == []


def test_a_broken_progress_callback_does_not_cost_the_clips(world):
    world.cut = lambda jobs: ({"index": j[0], "thumb_ok": True} for j in jobs)

    def boom(_):
        raise RuntimeError("db down")

    assert len(cut(on_progress=boom)) == 3
    assert world.local == []


def test_condensed_from_modal(world):
    world.condensed = lambda url, windows, put: 8.0

    url, duration = condense()

    assert (url, duration) == (f"https://r2/condensed/{GID}.mp4", 8.0)
    assert world.local == []


def test_condensed_falls_back_when_modal_fails(world):
    def run(*_):
        raise RuntimeError("not deployed")
    world.condensed = run

    assert condense()[1] == 42.0
    assert world.uploads == [f"condensed/{GID}.mp4"]


def test_progress_spans_shrink_for_modal_encoding():
    def share(spans, *names):
        return sum(spans[n][1] - spans[n][0] for n in names)
    slow = compute_stage_spans(True, False, modal=True)
    fast = compute_stage_spans(True, False, modal=True, modal_encode=True)
    assert share(slow, "cutting_clips", "condensing") > 0.5
    assert share(fast, "cutting_clips", "condensing") < 0.1
    assert "condensing" not in compute_stage_spans(False, False, modal=True, modal_encode=True)
