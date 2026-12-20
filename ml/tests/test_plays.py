"""CF-700: play highlights from ball-flight arcs, `ml/pipeline/plays.py`.

Synthetic flights with known structure. The shape that matters most: a fast
fall that nothing rises out of is an attack; the same fall with a flight
rising out of its end at once is a pass or a set, and is not.
"""
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from ml.pipeline import plays  # noqa: E402
from ml.pipeline.rally_arcs import ArcRow, Flights  # noqa: E402

# The clip action types the product stores (api/app/models/clip.py ActionType).
ACTION_TYPES = {"spike", "serve", "dig", "set", "block", "unknown"}


def _flight(t0: float, dur: float = 0.4, speed: float = 4.0, rise: float = 1.0, drop: float = 1.0,
            dx: float = 0.05, membership: float = 0.9) -> ArcRow:
    return ArcRow(t0=t0, t1=t0 + dur, n=10, speed=speed, vx=1.0, rise=rise, drop=drop, dx=dx,
                  membership=membership)


def _fall(t0: float, speed: float = 12.0, dx: float = 0.05) -> ArcRow:
    """A fast flight that only falls: a set coming down to a hitter, or a pass."""
    return _flight(t0, dur=0.25, speed=speed, rise=0.05, drop=1.5, dx=dx)


def _rally(start: float, *extra: ArcRow) -> list[ArcRow]:
    """A serve and a couple of ordinary flights, then whatever is given."""
    return [_flight(start, speed=9.0), _flight(start + 1.2), _flight(start + 2.2), *extra]


def _flights(rows: list[ArcRow], duration: float = 120.0) -> Flights:
    return Flights(duration=duration, fps=30.0, width=1920, height=1080, m_per_px=0.008, rows=rows,
                   tracklets=[], blob_count=np.zeros(int(duration * 30)), court=None)


def test_a_fast_fall_that_ends_the_rally_is_a_kill():
    rows = _rally(10.0, _fall(14.0, speed=13.0))  # the hit at 14.25, rally over at 15.5
    rp = plays.describe(rows, 10.0, 15.5)
    assert rp.play == "kill" and rp.key_time == 14.25
    assert rp.score >= plays.HIGHLIGHT_MIN_SCORE


def test_the_same_fall_sent_straight_back_up_is_not_an_attack():
    rows = _rally(10.0, _fall(14.0, speed=13.0), _flight(14.3, rise=2.5, drop=0.0))
    rp = plays.describe(rows, 10.0, 16.0)
    assert rp.attacks == [] and rp.play != "kill"  # a hard ball received: a defence candidate at most
    assert rp.score < plays.HIGHLIGHT_MIN_SCORE


def test_the_serve_is_not_an_attack():
    rows = [_fall(10.5, speed=14.0), _flight(11.2)]
    assert plays.describe(rows, 10.0, 12.5).attacks == []


def test_a_dug_attack_is_not_a_kill_but_a_big_one_is_a_spike():
    rows = _rally(10.0, _fall(14.0, speed=13.0), _flight(14.9, rise=2.0), _flight(16.0), _flight(17.5))
    rp = plays.describe(rows, 10.0, 19.0)
    assert rp.kill is None and rp.digs >= 1
    assert rp.play == "spike"


def test_a_slow_dug_attack_alone_is_not_a_highlight():
    rows = _rally(10.0, _fall(14.0, speed=9.0), _flight(14.9, rise=2.0), _flight(16.0), _flight(17.5))
    assert plays.describe(rows, 10.0, 19.0).score < plays.HIGHLIGHT_MIN_SCORE


def test_a_stuffed_attack_is_a_block_not_a_kill():
    back = _flight(14.35, dur=0.3, speed=7.0, rise=0.1, drop=1.0, dx=-0.05)  # straight back, falling
    rp = plays.describe(_rally(10.0, _fall(14.0, speed=10.0, dx=0.05), back), 10.0, 15.5)
    assert rp.kill is None and rp.play == "block"


def test_another_courts_flights_do_not_count():
    rows = _rally(10.0, _fall(14.0, speed=13.0))
    rows[-1].membership = 0.05
    assert plays.describe(rows, 10.0, 15.5).attacks == []


def test_a_short_rally_is_clipped_whole_and_a_long_one_from_the_setup_and_both_to_their_end():
    short = plays.describe(_rally(10.0, _fall(14.0, speed=13.0)), 10.0, 15.5)
    assert plays.clip_window(short, 120.0) == (10.0 - plays.PAD_BEFORE, 15.5 + plays.PAD_AFTER)

    steady = [_flight(t) for t in np.arange(20.0, 48.0, 1.5)]
    long_ = plays.describe([*steady, _fall(48.0, speed=13.0)], 20.0, 49.5)
    start, end = plays.clip_window(long_, 120.0)
    assert 20.0 < start <= long_.key_time - plays.SETUP_SEC
    assert end == 49.5 + plays.PAD_AFTER  # never short of the rally's end


def test_detections_carry_the_product_action_types_best_first():
    rows = [*_rally(10.0, _fall(14.0, speed=9.0)),                       # a kill, modest
            *_rally(30.0, _fall(34.0, speed=14.0)),                      # a kill, hard
            *_rally(60.0, _fall(64.0, speed=13.0), _flight(64.3, rise=2.5, drop=0.0))]  # a pass
    out = plays.highlight_detections(_flights(rows), [(10.0, 15.5), (30.0, 35.5), (60.0, 66.0)])
    assert sorted(d["features"]["rally_start"] for d in out) == [10.0, 30.0]  # not the pass
    assert [d["highlight_score"] for d in out] == sorted((d["highlight_score"] for d in out), reverse=True)
    for d in out:
        assert d["action"] in ACTION_TYPES and d["labels"] == [d["action"]]
        assert plays.HIGHLIGHT_MIN_SCORE <= d["highlight_score"] <= 1.0
        assert 0.0 < d["confidence"] <= 1.0
        assert d["end"] >= d["features"]["rally_end"]
    assert set(plays.ACTION_OF.values()) <= ACTION_TYPES


def test_within_a_tier_the_surer_rally_ranks_first():
    """Not the faster attack: for the camera's own side's attacks the speed
    measured is the set's fall."""
    fast_but_doubtful = plays.describe(_rally(10.0, _fall(14.0, speed=15.0)), 10.0, 15.5, rally_confidence=0.6)
    slow_but_sure = plays.describe(_rally(30.0, _fall(34.0, speed=8.5)), 30.0, 35.5, rally_confidence=0.9)
    assert fast_but_doubtful.play == slow_but_sure.play == "kill"
    assert slow_but_sure.score > fast_but_doubtful.score


def test_an_ace_is_found_but_not_yet_a_highlight():
    """Every ace the rule found on test2-5 was outside the labelled rallies."""
    rp = plays.describe([_fall(10.1, speed=12.0), _flight(10.9, speed=3.0)], 10.0, 12.5)
    assert rp.play == "ace" and rp.score < plays.HIGHLIGHT_MIN_SCORE


def test_a_looser_line_lists_slow_attacks_and_aces_as_candidates_for_labelling():
    """Below the highlight line, so the product is unchanged; listed only when asked."""
    slow = _rally(10.0, _fall(14.0, speed=9.0), _flight(14.9, rise=2.0), _flight(16.0), _flight(17.5))
    ace = [_fall(40.1, speed=12.0), _flight(40.9, speed=3.0)]
    fl, found = _flights([*slow, *ace]), [(10.0, 19.0), (40.0, 42.5)]
    assert plays.highlight_detections(fl, found) == []
    out = plays.highlight_detections(fl, found, min_score=plays.LABELLING_MIN_SCORE)
    assert sorted(d["features"]["play"] for d in out) == ["ace", "spike"]
    assert all(plays.LABELLING_MIN_SCORE <= d["highlight_score"] < plays.HIGHLIGHT_MIN_SCORE for d in out)
