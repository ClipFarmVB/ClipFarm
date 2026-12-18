"""CF-699: rally boundaries from ball-flight arcs, `ml/pipeline/rally_arcs.py`.

Synthetic tracks with known structure: a stretch of tall flights back to back
(a rally) and a stretch of the ball held still (dead time). Plus the contract
between the committed weights and the feature code.
"""
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from ml.pipeline import rally_arcs as ra  # noqa: E402

FPS, W, H, G_PX = 30.0, 1920, 1080, 1100.0


def _flight(f0: int, n: int, x0: float, y0: float, vx: float, vy: float) -> np.ndarray:
    t = np.arange(n) / FPS
    return np.c_[f0 + np.arange(n), x0 + vx * t, y0 + vy * t + 0.5 * G_PX * t * t,
                 np.full(n, 0.8), np.full(n, 9.0), np.full(n, 22.0)]


def _game() -> tuple[np.ndarray, int]:
    """60s: 10-25s a rally (flights every ~1s, alternating sides), the rest a
    ball held near the floor."""
    rows = []
    for k in range(15):
        f0 = int((10 + k) * FPS)
        rows.append(_flight(f0, 24, 700 + (k % 2) * 400, 650, (-1) ** k * 450, -950))
    held = np.arange(0, int(60 * FPS), 2)
    held = held[(held < 9 * FPS) | (held > 27 * FPS)]
    rows.append(np.c_[held, np.full(len(held), 300.0), np.full(len(held), 900.0), np.full(len(held), 0.7),
                      np.full(len(held), 9.0), np.full(len(held), 22.0)])
    # long arcs elsewhere so gravity has a sample
    for k in range(12):
        rows.append(_flight(int((30 + 2 * k) * FPS), 15, 200, 300, 0, -100))
    return np.concatenate(rows), int(60 * FPS)


def test_flight_features_are_high_in_the_rally_and_low_while_the_ball_is_held():
    det, n = _game()
    fl = ra.flights_from_track(det, FPS, W, H, n)
    t, X, names = ra.features(fl)
    col = names.index("cov_fast_main_3s")
    rally = X[(t > 12) & (t < 23), col].mean()
    held = X[(t > 1) & (t < 6), col].mean()  # clear of the rally by more than the 3s window
    assert rally > 0.3 and held == 0.0
    assert names == sorted(names) and X.shape == (len(t), len(names))


def _lob(f0: int, x: float, g_px: float, radius: float) -> np.ndarray:
    """A half-second vertical lob at image column x, falling at g_px."""
    t = np.arange(15) / FPS
    return np.c_[f0 + np.arange(15), np.full(15, x), 600 - 0.45 * g_px * t + 0.5 * g_px * t * t,
                 np.full(15, 0.8), np.full(15, 9.0), np.full(15, radius)]


def test_the_metre_scale_comes_from_the_camera_s_own_court():
    # The camera's court, near (a 22px ball), and twice as many lobs on a court
    # beside it, twice as far (11px), whose balls fall half as many px/s^2.
    near = [_lob(int(2 * k * FPS), 960 + (k % 3 - 1) * 150, 1100.0, 22.0) for k in range(14)]
    beside = [_lob(int((2 * k + 1) * FPS), 1750, 550.0, 11.0) for k in range(30)]
    fl = ra.flights_from_track(np.concatenate(near + beside), FPS, W, H, int(62 * FPS))
    assert fl.court is not None
    assert fl.m_per_px == pytest.approx(ra.G / 1100.0, rel=0.05)


def test_decode_merges_close_segments_and_drops_blips():
    t = (np.arange(120) + 0.5) * ra.BIN_SEC  # 60s
    p = np.zeros(120)
    p[20:30] = 0.9   # 10-15s
    p[34:44] = 0.9   # 17-22s: 2s gap -> merged
    p[80:81] = 0.9   # a lone half second -> smoothed below threshold, dropped
    out = ra.decode(t, p, threshold=0.5, duration=60.0)
    assert len(out) == 1
    assert out[0][0] == pytest.approx(10.0, abs=0.5) and out[0][1] == pytest.approx(22.0, abs=0.5)


def test_condense_windows_pad_clamp_and_merge():
    out = ra.condense_windows([(0.5, 5.0), (6.0, 9.0), (50.0, 59.5)], 60.0, pad_before=1.0, pad_after=1.5)
    assert out == [(0.0, 10.5), (49.0, 60.0)]


def test_the_committed_weights_match_the_feature_code():
    w = ra.load_weights()
    det, n = _game()
    _, X, names = ra.features(ra.flights_from_track(det, FPS, W, H, n))
    assert w["features"] == names
    assert len(w["coef"]) == len(w["mean"]) == len(w["scale"]) == X.shape[1]
    assert w["trained_on"] == ["test2", "test4", "test5"]  # test3 is never fitted on
    p = ra.in_play_probability(X, names, w)
    assert np.all((p >= 0) & (p <= 1))


def test_weights_for_other_features_are_refused(tmp_path):
    w = ra.load_weights()
    with pytest.raises(ValueError, match="columns"):
        ra.in_play_probability(np.zeros((1, len(w["features"]))), list(reversed(w["features"])), w)
    bad = tmp_path / "w.json"
    bad.write_text('{"feature_version": 0}')
    with pytest.raises(ValueError, match="feature_version"):
        ra.load_weights(bad)
