"""
Fit and report the arc rally model (CF-699): `ml/pipeline/rally_arcs.py`.

Leave one game out over test2/4/5: each fold fits on two games and scores the
third, so every number printed for those three is held out. test3 (another
gym and ball) is never fitted on: it is scored once by the model fitted on all
three, which is the one `--write` saves.

Per game, the same columns as the dead-time ladder, plus rally by rally:
dead time removed, live play cut, live cut beyond ±1s of a labelled
boundary, net at 4:1, and intact / broken / deleted at ±1s. The per-rally
definitions are CF-697's (`rally_match.integrity` / `live_cut_beyond`, on
#705); they are restated in `_integrity` here so this file runs on main
until that lands.

Needs a dense track per fixture video in `ml/eval/heatmap_tracks/{md5}.npz`
(gitignored), from `python -m ml.pipeline.ball_heatmap track VIDEO OUT`.

    python -m ml.eval.train_rally_arcs            # report only
    python -m ml.eval.train_rally_arcs --write    # also write the weights
"""
from __future__ import annotations

import argparse
import json
import subprocess
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from ml.eval.harness import load_deadtime_fixture
from ml.eval.metrics import evaluate_deadtime, intersect, intersect_length, subtract, total_length, union
from ml.pipeline import rally_arcs as ra
from ml.pipeline.ball_heatmap import HeatmapTrack
from ml.pipeline.intervals import Interval

TRACK_DIR = Path(__file__).resolve().parent / "heatmap_tracks"
FIXTURES = Path(__file__).resolve().parent / "fixtures"
TRAIN = ("test2", "test4", "test5")
HOLDOUT = ("test3",)
LIVE_CUT_COST = 4.0
TOL = 1.0
# Bins this close to a labelled boundary are left out of the fit: mm:ss labels
# put the true edge anywhere within ±0.5s, and reaction time adds to that.
IGNORE_NEAR_BOUNDARY = 0.75
L2, ITERS, LR = 1.0, 600, 0.5
THRESHOLD = 0.25
PAD_BEFORE, PAD_AFTER = 1.0, 1.5


@dataclass
class Game:
    test_id: str
    human_keep: list[Interval]
    duration: float
    t: np.ndarray
    X: np.ndarray
    names: list[str]
    y: np.ndarray
    use: np.ndarray


def load(test_id: str) -> Game:
    fx = load_deadtime_fixture(test_id)
    md5 = json.loads((FIXTURES / f"{test_id}_deadtime.json").read_text())["source_video_md5"]
    tr = HeatmapTrack.load(TRACK_DIR / f"{md5}.npz")
    fl = ra.flights_from_track(tr.det, tr.fps, tr.width, tr.height, tr.nframes)
    t, X, names = ra.features(fl)
    y = np.zeros(len(t))
    near = np.zeros(len(t), bool)
    for s, e in fx.keep:
        y[(t >= s) & (t <= e)] = 1
        near |= (np.abs(t - s) < IGNORE_NEAR_BOUNDARY) | (np.abs(t - e) < IGNORE_NEAR_BOUNDARY)
    return Game(test_id, fx.keep, fx.duration, t, X, names, y, ~near)


def fit(games: Sequence[Game]) -> dict:
    X = np.concatenate([g.X[g.use] for g in games])
    y = np.concatenate([g.y[g.use] for g in games])
    mean, scale = X.mean(0), X.std(0) + 1e-6
    Z = (X - mean) / scale
    w, b = np.zeros(Z.shape[1]), 0.0
    for _ in range(ITERS):  # plain gradient descent: deterministic, numpy only
        p = 1.0 / (1.0 + np.exp(-(Z @ w + b)))
        w -= LR * (Z.T @ (p - y) / len(y) + L2 * w / len(y))
        b -= LR * float(np.mean(p - y))
    return {"feature_version": ra.FEATURE_VERSION, "features": games[0].names, "mean": mean.tolist(),
            "scale": scale.tolist(), "coef": w.tolist(), "intercept": b, "threshold": THRESHOLD}


def _rallies_of(human_keep: list[Interval], duration: float) -> list[Interval]:
    return intersect(human_keep, [(0.0, duration)])


def _integrity(human_keep: list[Interval], windows: list[Interval], duration: float) -> dict[str, int]:
    """CF-697's rally_match.integrity at ±TOL (see the module docstring)."""
    keep = union(windows)
    out = {"intact": 0, "broken": 0, "deleted": 0}
    for s, e in _rallies_of(human_keep, duration):
        kept = intersect_length([(s, e)], keep)
        if kept <= 1e-6:
            out["deleted"] += 1
        elif e - s > 2 * TOL:
            out["intact" if intersect_length([(s + TOL, e - TOL)], keep) >= e - s - 2 * TOL - 1e-6 else "broken"] += 1
        else:
            out["intact" if kept >= 0.5 * (e - s) - 1e-6 else "broken"] += 1
    return out


def _live_cut_beyond(human_keep: list[Interval], windows: list[Interval], duration: float) -> float:
    spans = _rallies_of(human_keep, duration)
    bands = union([(max(0.0, b - TOL), b + TOL) for s, e in spans for b in (s, e)])
    return total_length(subtract(subtract(spans, union(windows)), bands))


def score(game: Game, weights: dict) -> dict:
    p = ra.in_play_probability(game.X, game.names, weights)
    rallies = ra.decode(game.t, p, float(weights["threshold"]), game.duration)
    windows = ra.condense_windows(rallies, game.duration, PAD_BEFORE, PAD_AFTER)
    s = evaluate_deadtime(game.human_keep, windows, game.duration)
    dead = (s.dead_removed_pct or 0.0) * s.human_dead_sec
    return {"test_id": game.test_id, "dead_removed_pct": s.dead_removed_pct, "dead_removed_sec": dead,
            "dead_sec": s.human_dead_sec, "live_cut_sec": s.live_removed_sec,
            "live_cut_beyond_sec": _live_cut_beyond(game.human_keep, windows, game.duration),
            "net_sec": dead - LIVE_CUT_COST * s.live_removed_sec,
            **_integrity(game.human_keep, windows, game.duration), "windows": windows}


def folds(games: dict[str, Game]) -> list[dict]:
    rows = []
    for held in TRAIN:
        rows.append(score(games[held], fit([games[g] for g in TRAIN if g != held])))
    full = fit([games[g] for g in TRAIN])
    rows.extend(score(games[g], full) for g in HOLDOUT)
    return rows


def print_table(rows: Sequence[dict]) -> None:
    print(f"{'fixture':<9}{'dead removed':>13}{'live cut':>10}{'beyond±1s':>11}{'net 4:1':>10}"
          f"{'intact/broken/deleted':>23}")
    for r in rows:
        tag = " (never fitted)" if r["test_id"] in HOLDOUT else " (held out)"
        print(f"{r['test_id']:<9}{100 * (r['dead_removed_pct'] or 0):>12.1f}%{r['live_cut_sec']:>9.1f}s"
              f"{r['live_cut_beyond_sec']:>10.1f}s{r['net_sec']:>+9.1f}s"
              f"{r['intact']:>12}/{r['broken']}/{r['deleted']}{tag}")
    comp = [r for r in rows if r["test_id"] in TRAIN]
    dead = sum(r["dead_removed_sec"] for r in comp) / sum(r["dead_sec"] for r in comp)
    print(f"{'test2/4/5':<9}{100 * dead:>12.1f}%{sum(r['live_cut_sec'] for r in comp):>9.1f}s"
          f"{sum(r['live_cut_beyond_sec'] for r in comp):>10.1f}s{sum(r['net_sec'] for r in comp):>+9.1f}s"
          f"{sum(r['intact'] for r in comp):>12}/{sum(r['broken'] for r in comp)}/{sum(r['deleted'] for r in comp)}")


def git_commit() -> str:
    try:
        return subprocess.run(["git", "rev-parse", "--short", "HEAD"], capture_output=True, text=True,
                              check=True).stdout.strip()
    except Exception:
        return "unknown"


def main(argv: Sequence[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description="Fit and report the arc rally model (CF-699).")
    ap.add_argument("--write", action="store_true", help=f"write the weights to {ra.WEIGHTS_PATH}")
    args = ap.parse_args(argv)
    games = {t: load(t) for t in TRAIN + HOLDOUT}
    rows = folds(games)
    print_table(rows)
    if args.write:
        weights = fit([games[g] for g in TRAIN])
        weights["trained_on"] = list(TRAIN)
        weights["git_commit"] = git_commit()
        weights["folds"] = [{k: (round(v, 3) if isinstance(v, float) else v) for k, v in r.items() if k != "windows"}
                            for r in rows]
        ra.WEIGHTS_PATH.write_text(json.dumps(weights, indent=1) + "\n", encoding="utf-8")
        print(f"wrote {ra.WEIGHTS_PATH}")


if __name__ == "__main__":
    main()
