"""CF-698: ball flights from a dense heatmap track, `ml/pipeline/ball_arcs.py`.

Every case is a synthetic track built from known physics, so the expected
answer is the physics: two parabolas joined at a contact, a ball parked on the
floor, gravity at a known pixel scale, and two courts at known depths.
"""
import math
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from ml.pipeline import ball_arcs as ba  # noqa: E402

FPS, W, H = 30.0, 1920, 1080
G_PX = 1100.0  # px/s^2: gravity at this scale


def flight(t0: float, n: int, x0: float, y0: float, vx: float, vy: float, g: float = G_PX,
           radius: float = 20.0) -> np.ndarray:
    """det rows (frame, x, y, peak, area, radius) of one free flight."""
    f = np.arange(n) + round(t0 * FPS)
    t = (f - f[0]) / FPS
    return np.c_[f, x0 + vx * t, y0 + vy * t + 0.5 * g * t * t, np.full(n, 0.8), np.full(n, 9.0),
                 np.full(n, radius)]


def test_two_flights_joined_at_a_contact_are_two_arcs():
    up = flight(1.0, 20, 600, 700, 300, -900)
    f_end = int(up[-1, 0])
    # the second flight leaves the first one's last point with a new velocity
    down = flight((f_end + 1) / FPS, 20, up[-1, 1] + 10, up[-1, 2] - 5, -500, -300)
    arcs = ba.arcs_from_tracklets(ba.build_tracklets(np.r_[up, down], FPS, H), FPS, H)
    assert len(arcs) == 2
    assert arcs[0].ay == pytest.approx(G_PX, rel=0.02)
    assert arcs[0].vx == pytest.approx(300, rel=0.02) and arcs[1].vx == pytest.approx(-500, rel=0.02)
    assert arcs[0].t1 <= arcs[1].t0


def test_a_parked_ball_does_not_capture_the_flight():
    fl = flight(1.0, 30, 400, 600, 600, -800)
    parked = np.c_[fl[:, 0], np.full(30, 1500.0), np.full(30, 900.0), np.full(30, 0.9), np.full(30, 9.0),
                   np.full(30, 15.0)]
    trs = ba.build_tracklets(np.r_[fl, parked], FPS, H)
    assert sorted(len(t.frames) for t in trs) == [30, 30]
    arcs = ba.arcs_from_tracklets(trs, FPS, H)
    assert len(arcs) == 1  # the parked ball never moves, so it is no flight
    assert arcs[0].x0 == pytest.approx(400)


def test_an_outlier_blob_is_left_out_of_every_arc():
    # A skip happens only between arcs, so one bad detection mid-flight splits
    # the flight in two, but both halves still fit the true parabola.
    fl = flight(0.0, 30, 400, 600, 600, -800)
    fl[15, 2] += 60
    segs = ba.segment_tracklet(fl[:, 0] / FPS, fl[:, 1], fl[:, 2], H)
    assert all(not (i0 <= 15 <= i1) for i0, i1 in segs)
    assert sum(i1 - i0 + 1 for i0, i1 in segs) == 29


def test_gravity_is_the_median_ay_of_long_arcs():
    det = np.concatenate([flight(2.0 * k, 18, 300 + 40 * k, 700, 200, -700) for k in range(12)])
    arcs = ba.arcs_from_tracklets(ba.build_tracklets(det, FPS, H), FPS, H)
    assert ba.gravity_px(arcs) == pytest.approx(G_PX, rel=0.02)
    assert ba.gravity_px(arcs[:5]) is None  # too few long arcs to say


def _court_arcs(n: int, x_px: float, radius: float, t_base: float, rng: np.random.Generator) -> list[ba.Arc]:
    out = []
    for k in range(n):
        x = x_px + rng.normal(0, 40)
        out.append(ba.Arc(t0=t_base + k, t1=t_base + k + 0.6, n=18, x0=x, y0=500, x1=x + 30, y1=520,
                          vx=50, vy0=-600, ay=G_PX, y_apex=400, rms=1.0, peak=0.7,
                          radius=radius * math.exp(rng.normal(0, 0.1)), path_px=300))
    return out


def test_the_camera_court_is_the_nearest_cluster_and_others_score_low():
    rng = np.random.default_rng(0)
    near = _court_arcs(40, W / 2, 22.0, 0, rng)            # big ball: the camera's court
    behind = _court_arcs(60, W / 2 + 300, 9.0, 100, rng)   # small ball, more of it: a court behind
    court = ba.find_court(near + behind, W, H)
    assert court is not None and court.by_radius
    assert court.lnz_c == pytest.approx(math.log(ba.BALL_RADIUS_M / 22.0), abs=0.15)
    assert np.mean([ba.court_membership(a, court) for a in near]) > 0.6
    assert np.mean([ba.court_membership(a, court) for a in behind]) < 0.1


def test_a_blurred_fast_ball_reads_nearer_and_is_not_penalised():
    rng = np.random.default_rng(1)
    court = ba.find_court(_court_arcs(40, W / 2, 22.0, 0, rng), W, H)
    blurred = _court_arcs(1, W / 2, 40.0, 50, rng)[0]  # radius inflated: "nearer"
    assert ba.court_membership(blurred, court) > 0.8


def test_without_radii_gravity_is_the_depth_cue():
    rng = np.random.default_rng(2)
    near = _court_arcs(40, W / 2, 0.0, 0, rng)
    far = _court_arcs(40, W / 2 + 500, 0.0, 100, rng)
    for a in far:
        a.ay = G_PX / 2.5  # 2.5x deeper
    court = ba.find_court(near + far, W, H)
    assert court is not None and not court.by_radius
    assert np.mean([ba.court_membership(a, court) for a in near]) > 0.6
    assert np.mean([ba.court_membership(a, court) for a in far]) < 0.1


def test_no_court_means_no_opinion():
    a = _court_arcs(1, W / 2, 20.0, 0, np.random.default_rng(3))[0]
    assert ba.court_membership(a, None) == 0.5
    assert ba.find_court([a], W, H) is None
