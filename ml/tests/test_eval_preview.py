"""CF-702: the detection preview's page, and when it reuses a saved ball track."""
import json
import sys
import types
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from ml.eval import preview  # noqa: E402
from ml.pipeline.ball import BallPosition, TrackedBall  # noqa: E402


def _preview(**kw):
    base = dict(
        duration=100.0,
        rallies=[preview.Rally(10.0, 18.0, "spike", 0.8, True),
                 preview.Rally(40.0, 45.0, "<b>dig", 0.1, False)],
        keep=[(8.0, 20.0), (38.0, 46.0)], built_by="guarded", contacts=7, positions=90,
    )
    return preview.Preview(**{**base, **kw})


def test_the_page_lists_every_rally_and_escapes_what_it_prints():
    page = preview.build_html("a&b.mp4", "a%26b.mp4", _preview())

    assert "1 clips from 2 rallies" in page
    assert "keeps 0:20 of 1:40" in page
    assert "left:10.000%;width:8.000%" in page
    assert "&lt;b&gt;dig" in page and "<b>dig" not in page
    assert "a&amp;b.mp4" in page
    assert "keep=[[8.0, 20.0], [38.0, 46.0]]" in page


def test_a_video_with_no_rallies_still_renders():
    assert "0 clips from 0 rallies" in preview.build_html("x", "x", _preview(rallies=[], keep=[]))


@pytest.fixture
def tracker(monkeypatch):
    """Stands in for the worker's tracker and counts its calls."""
    calls = []

    def track(video, tmp, sample_every, r2_key):
        calls.append(r2_key)
        return TrackedBall(positions=[_position(1.0)])
    tasks = types.ModuleType("app.workers.tasks")
    tasks._track_ball_cached = track
    for name, mod in (("app", types.ModuleType("app")),
                      ("app.workers", types.ModuleType("app.workers")),
                      ("app.workers.tasks", tasks)):
        monkeypatch.setitem(sys.modules, name, mod)
    return calls


def _position(t):
    import dataclasses
    fields = {f.name: 1 for f in dataclasses.fields(BallPosition)}
    return BallPosition(**{**fields, "time": t})


def test_the_track_is_made_once_and_then_reused(tmp_path, tracker):
    video = tmp_path / "game.mp4"
    first = preview.load_or_track(video, "raw/g.mp4", 20)
    again = preview.load_or_track(video, "raw/g.mp4", 20)

    assert tracker == ["raw/g.mp4"]
    # As dicts: other tests here re-import ml.pipeline.ball, so the class can differ.
    assert [vars(p) for p in again.positions] == [vars(p) for p in first.positions]


def test_a_track_from_other_tracking_code_is_not_reused(tmp_path, tracker):
    video = tmp_path / "game.mp4"
    preview.load_or_track(video, "", 20)
    saved = preview.track_path(video)
    data = json.loads(saved.read_text())
    data["made_with"]["version"] = "older"
    saved.write_text(json.dumps(data))

    preview.load_or_track(video, "", 20)

    assert len(tracker) == 2


@pytest.fixture
def worker_condense_test(monkeypatch):
    """The worker's encode test, without importing the worker's dependencies."""
    tasks = types.ModuleType("app.workers.tasks")
    tasks.CONDENSE_MIN_TRIM_FRACTION = 0.02
    tasks._worth_condensing = lambda kept, duration: kept < duration * (1.0 - 0.02)
    for name, mod in (("app", types.ModuleType("app")),
                      ("app.workers", types.ModuleType("app.workers")),
                      ("app.workers.tasks", tasks)):
        monkeypatch.setitem(sys.modules, name, mod)


def test_a_cut_a_real_run_would_not_encode_is_not_reported_as_a_condensed_video(
    worker_condense_test,
):
    whole = [(0.0, 1860.0)]
    assert preview.no_condense_reason(whole, True, 1860.0).startswith("abstained")
    assert preview.no_condense_reason([(0.0, 1850.0)], False, 1860.0) == "trims under 2%"
    assert preview.no_condense_reason([], False, 1860.0) == "no play found"
    assert preview.no_condense_reason([(0.0, 900.0)], False, 1860.0) == ""

    reason = preview.no_condense_reason(whole, True, 1860.0)
    page = preview.build_html("x", "x", _preview(
        duration=1860.0, rallies=[], keep=whole, no_condense=reason,
    ))
    assert "Condensed video keeps" not in page
    assert "No condensed video (abstained: ball track too sparse to judge;" in page
    assert 'id="skip" disabled' in page


def test_the_condense_reason_matches_the_worker(worker_condense_test):
    """The stub above copies the worker's rule; fail if the worker's changes."""
    import ast
    src = (preview.REPO / "api/app/workers/tasks.py").read_text()
    tree = ast.parse(src)
    consts = {t.id: n.value.value for n in tree.body if isinstance(n, ast.Assign)
              for t in n.targets if isinstance(t, ast.Name) and isinstance(n.value, ast.Constant)}
    assert consts["CONDENSE_MIN_TRIM_FRACTION"] == 0.02
    assert "return kept_seconds < video_duration * (1.0 - CONDENSE_MIN_TRIM_FRACTION)" in src
