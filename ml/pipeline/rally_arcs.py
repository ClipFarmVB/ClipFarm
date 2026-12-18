"""
Rally boundaries from ball-flight arcs (CF-699).

A rally on camera is tall ball flights back to back. Dead time is the ball
held, bounced, rolled back to the server, or flying on another court. This
module reads that difference off the dense track of `ball_heatmap` /
`ball_arcs`:

1. Every half second gets features from the flights around it, in metres
   from the gravity of the camera's own court's arcs: how much of the time a
   fast flight on the camera's court is in the air, how fast, how high, how
   far sideways, how often a new flight starts, how often a ball is seen at
   all, how many balls are seen at once, and how much of the flight time is
   on the camera's court. The windows are ±0.5, 1, 3 and 6 s.
2. A logistic model (`rally_arcs_weights.json`) turns each half second into
   P(in play). It is fitted by `ml/eval/train_rally_arcs.py`, leave one game
   out on test2/4/5, and test3 is never fitted on.
3. Half seconds at or above the threshold, smoothed over 1.5 s, become
   segments. Segments less than `MERGE_GAP_SEC` apart merge, and segments
   shorter than `MIN_RALLY_SEC` drop. Those are the rallies, with no padding.

`condense_windows` pads the rallies for the condensed game, and the highlight
stage frames its clips on the same rallies, so the two always agree.

Pure numpy, like `ball_arcs`.
"""
from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from ml.pipeline.ball_arcs import (
    G,
    Arc,
    Court,
    Tracklet,
    arcs_from_tracklets,
    build_tracklets,
    court_membership,
    find_court,
    gravity_px,
)
from ml.pipeline.intervals import Interval, merge_intervals

WEIGHTS_PATH = Path(__file__).with_name("rally_arcs_weights.json")
FEATURE_VERSION = 1

BIN_SEC = 0.5
FAST_MPS = 3.0          # a flight this fast (m/s) counts as "fast"
ON_COURT = 0.3          # court_membership above this is the camera's court
OFF_COURT = 0.05        # below this an arc is another court's and is ignored
SCALE_MEMBERSHIP = 0.5  # arcs this surely on the camera's court set the metre scale
FLYING_MPS = 2.5        # a tracklet step this fast is the ball in the air
SMOOTH_BINS = 3
MERGE_GAP_SEC = 3.0
MIN_RALLY_SEC = 1.0
DEFAULT_GRAVITY_FH = 1.05  # gravity in frame heights / s^2 when too few long arcs


@dataclass
class ArcRow:
    t0: float
    t1: float
    n: int
    speed: float      # m/s along the observed path
    vx: float         # m/s, horizontal on screen
    rise: float       # m from the launch point to the apex
    drop: float       # m from the apex to the end
    dx: float         # signed horizontal displacement, frame widths
    membership: float

    @property
    def duration(self) -> float:
        return max(self.t1 - self.t0, 1e-3)


@dataclass
class Flights:
    """Everything the features read, from one heatmap track."""
    duration: float
    fps: float
    width: int
    height: int
    m_per_px: float
    rows: list[ArcRow]
    tracklets: list[Tracklet]
    blob_count: np.ndarray  # per frame, blobs at or above 0.5
    court: Court | None


def court_gravity_px(arcs: list[Arc], court: Court | None) -> float | None:
    """Gravity in px/s^2 at the camera's own court, from its arcs alone.

    A court beside or behind it is farther away, so its balls fall fewer pixels
    per second: with two neighbours in view, the median over every arc came out
    half the main court's (631 against 1299 px/s^2 on IMG_8943), and every
    speed in metres twice too fast.
    """
    if court is None:
        return None
    return gravity_px([a for a in arcs if court_membership(a, court) > SCALE_MEMBERSHIP])


def flights_from_track(det: np.ndarray, fps: float, width: int, height: int, nframes: int) -> Flights:
    tracklets = build_tracklets(det, fps, height)
    arcs = arcs_from_tracklets(tracklets, fps, height)
    court = find_court(arcs, width, height)
    g = court_gravity_px(arcs, court) or gravity_px(arcs) or DEFAULT_GRAVITY_FH * height
    m_per_px = G / g
    rows = [_row(a, m_per_px, width, court) for a in arcs]
    frames = det[det[:, 3] >= 0.5, 0].astype(int)
    count = np.bincount(frames[(frames >= 0) & (frames < nframes)], minlength=nframes)[:nframes]
    return Flights(duration=nframes / fps, fps=fps, width=width, height=height, m_per_px=m_per_px,
                   rows=rows, tracklets=tracklets, blob_count=count, court=court)


def _row(a: Arc, m_per_px: float, width: int, court: Court | None) -> ArcRow:
    return ArcRow(
        t0=a.t0, t1=a.t1, n=a.n,
        speed=a.path_px / max(a.duration, 1e-3) * m_per_px,
        vx=abs(a.vx) * m_per_px,
        rise=max(a.y0 - a.y_apex, 0.0) * m_per_px,
        drop=max(a.y1 - a.y_apex, 0.0) * m_per_px,
        dx=(a.x1 - a.x0) / width,
        # a short arc's depth is too noisy to judge: neutral, just on-court
        membership=court_membership(a, court) if a.n >= 6 else ON_COURT,
    )


def _window_sum(x: np.ndarray, k: int) -> np.ndarray:
    c = np.concatenate([[0.0], np.cumsum(x)])
    idx = np.arange(len(x))
    return c[np.clip(idx + k + 1, 0, len(x))] - c[np.clip(idx - k, 0, len(x))]


def _window_max(x: np.ndarray, k: int) -> np.ndarray:
    pad = np.concatenate([np.zeros(k), x, np.zeros(k)])
    return np.lib.stride_tricks.sliding_window_view(pad, 2 * k + 1).max(1)


def features(fl: Flights) -> tuple[np.ndarray, np.ndarray, list[str]]:
    """Bin centres, the feature matrix, and its column names (sorted)."""
    nb = int(math.ceil(fl.duration / BIN_SEC))
    t = (np.arange(nb) + 0.5) * BIN_SEC
    cov_fast_main, cov_fast, cov_any = np.zeros(nb), np.zeros(nb), np.zeros(nb)
    starts_main, memb_w, memb_d = np.zeros(nb), np.zeros(nb), np.zeros(nb)
    max_sp, max_rise, max_vx = np.zeros(nb), np.zeros(nb), np.zeros(nb)
    for r in fl.rows:
        if r.n < 5 or r.membership < OFF_COURT:
            continue
        b0, b1 = int(r.t0 / BIN_SEC), min(int(r.t1 / BIN_SEC), nb - 1)
        if b0 >= nb:
            continue
        sl = slice(b0, b1 + 1)
        fast, main = r.speed > FAST_MPS, r.membership > ON_COURT
        cov_any[sl] += 1
        memb_w[sl] += r.membership * r.duration
        memb_d[sl] += r.duration
        if fast:
            cov_fast[sl] += 1
        if fast and main:
            cov_fast_main[sl] += 1
            starts_main[b0] += 1
        if main:
            max_sp[sl] = np.maximum(max_sp[sl], r.speed)
            max_rise[sl] = np.maximum(max_rise[sl], r.rise)
            max_vx[sl] = np.maximum(max_vx[sl], r.vx)
    frame_bin = np.minimum((np.arange(len(fl.blob_count)) / fl.fps / BIN_SEC).astype(int), nb - 1)
    per_bin = np.maximum(np.bincount(frame_bin, minlength=nb), 1)
    seen = np.bincount(frame_bin, weights=(fl.blob_count > 0).astype(float), minlength=nb) / per_bin
    multi = np.bincount(frame_bin, weights=(fl.blob_count > 1).astype(float), minlength=nb) / per_bin

    F: dict[str, np.ndarray] = {}
    for k, name in ((2, "1s"), (6, "3s"), (12, "6s")):
        width = 2 * k + 1
        F[f"cov_fast_main_{name}"] = _window_sum(np.minimum(cov_fast_main, 1), k) / width
        F[f"cov_fast_{name}"] = _window_sum(np.minimum(cov_fast, 1), k) / width
        F[f"cov_any_{name}"] = _window_sum(np.minimum(cov_any, 1), k) / width
        F[f"starts_main_{name}"] = _window_sum(starts_main, k)
        F[f"blob_rate_{name}"] = _window_sum(seen, k) / width
        F[f"multi_{name}"] = _window_sum(multi, k) / width
        mw, md = _window_sum(memb_w, k), _window_sum(memb_d, k)
        F[f"memb_{name}"] = np.where(md > 0, mw / np.maximum(md, 1e-9), 0.0)
    for k, name in ((2, "1s"), (6, "3s")):
        F[f"max_sp_{name}"] = np.minimum(_window_max(max_sp, k), 25) / 10
        F[f"max_rise_{name}"] = np.minimum(_window_max(max_rise, k), 8) / 4
        F[f"max_vx_{name}"] = np.minimum(_window_max(max_vx, k), 20) / 10

    # Tracklet steps: immune to how a flight was cut into arcs.
    fly, slow, vmax, path = np.zeros(nb), np.zeros(nb), np.zeros(nb), np.zeros(nb)
    for tr in fl.tracklets:
        f, x, y, _, _ = tr.arrays()
        if len(f) < 5:
            continue
        dt = np.diff(f) / fl.fps
        v = np.hypot(np.diff(x), np.diff(y)) / dt * fl.m_per_px
        if len(v) >= 3:  # one-step spikes are linking noise
            v = np.maximum(np.minimum(v, np.r_[v[1:], v[-1]]), np.minimum(v, np.r_[v[0], v[:-1]]))
        b = np.clip((f[1:] / fl.fps / BIN_SEC).astype(int), 0, nb - 1)
        if math.hypot(np.ptp(x), np.ptp(y)) > 0.03 * fl.height:
            np.add.at(fly, b[v > FLYING_MPS], 1)
            np.maximum.at(vmax, b, np.minimum(v, 30))
            np.add.at(path, b, np.minimum(v * dt, 3.0))
        else:
            np.add.at(slow, b, 1)
    frames_per_bin = np.bincount(frame_bin, minlength=nb).astype(float)
    fly = np.minimum(fly / np.maximum(frames_per_bin, 1), 1)
    slow = np.minimum(slow / np.maximum(frames_per_bin, 1), 1)
    for k, name in ((1, "05s"), (2, "1s"), (6, "3s"), (12, "6s")):
        width = 2 * k + 1
        F[f"fly_{name}"] = _window_sum(fly, k) / width
        F[f"slow_{name}"] = _window_sum(slow, k) / width
        F[f"path_{name}"] = np.minimum(_window_sum(path, k) / width, 10) / 3
    for k, name in ((1, "05s"), (3, "15s")):
        F[f"vmax_{name}"] = np.minimum(_window_max(vmax, k), 25) / 10
    names = sorted(F)
    return t, np.stack([F[n] for n in names], 1), names


def load_weights(path: Path = WEIGHTS_PATH) -> dict:
    w = json.loads(Path(path).read_text(encoding="utf-8"))
    if w.get("feature_version") != FEATURE_VERSION:
        raise ValueError(f"{path}: feature_version {w.get('feature_version')}, code is {FEATURE_VERSION}")
    return w


def in_play_probability(X: np.ndarray, names: list[str], weights: dict) -> np.ndarray:
    if names != weights["features"]:
        raise ValueError("feature columns do not match the weights file")
    z = (X - np.asarray(weights["mean"])) / np.asarray(weights["scale"])
    return 1.0 / (1.0 + np.exp(-(z @ np.asarray(weights["coef"]) + float(weights["intercept"]))))


def decode(t: np.ndarray, p: np.ndarray, threshold: float, duration: float) -> list[Interval]:
    """Unpadded rallies from per-bin probabilities."""
    if SMOOTH_BINS > 1:
        p = np.convolve(p, np.ones(SMOOTH_BINS) / SMOOTH_BINS, mode="same")
    on = np.r_[False, p >= threshold, False].astype(int)
    edges = np.flatnonzero(np.diff(on))
    segs = [(float(t[i] - BIN_SEC / 2), float(t[j - 1] + BIN_SEC / 2)) for i, j in zip(edges[::2], edges[1::2])]
    merged = merge_intervals(segs, MERGE_GAP_SEC)
    return [(max(0.0, s), min(duration, e)) for s, e in merged if e - s >= MIN_RALLY_SEC]


def rallies(fl: Flights, weights: dict | None = None) -> list[Interval]:
    weights = weights or load_weights()
    t, X, names = features(fl)
    return decode(t, in_play_probability(X, names, weights), float(weights["threshold"]), fl.duration)


def condense_windows(rallies: list[Interval], duration: float, pad_before: float = 1.0,
                     pad_after: float = 1.5, merge_gap_seconds: float = 0.0) -> list[Interval]:
    """The condensed game's keep-windows: each rally padded, overlaps merged."""
    padded = [(max(0.0, s - pad_before), min(duration, e + pad_after)) for s, e in rallies]
    return merge_intervals(padded, merge_gap_seconds)
