"""
Play highlights from ball-flight arcs (CF-700).

A highlight is a rally with a standout play in it, in the order the product
ranks them: kills and big spikes, then stuff blocks and aces, then great
defence. A long rally with nothing standout in it is not a highlight.

It reads the flights and rallies of `rally_arcs` (CF-699), so a highlight's
clip is framed on the same rally the condensed game keeps, and runs to that
rally's end: a clip never stops mid-play.

What an attack looks like to this camera. Behind the baseline and low, the
camera cuts off the top of a set: what it sees is the ball falling fast into
the frame and a hitter jumping to meet it at the bottom of that fall. The hit
sends the ball away fast, often out of the tracker's sight. A high ball
falling to a passer or a setter looks the same until its end, where the ball
goes straight back up from the same spot. So an attack is a fast flight on the
camera's court that only falls and that nothing rises out of: checked by eye on
IMG_8955 and IMG_8944, all 7 hitters' swings among their fast falling flights
pass that test, and 10 of the 12 balls that were passed, set or dropped do not.

Per rally, on the camera's court's flights:

- attack: at least ATTACK_MPS, rises at most MAX_ATTACK_RISE_M, falls at least
  MIN_ATTACK_DROP_M, starts SERVE_CLEAR_SEC or more into the rally (the serve
  falls fast too, but it is not an attack), and no flight rising at least
  RECEIVE_RISE_M starts within RECEIVE_GAP_SEC of its end. Its moment is its
  end: the hit.
- dig: a ball kept alive. Either an attack that a flight rising at least
  DIG_RISE_M follows within DIG_GAP_SEC, or a falling flight of at least
  DIG_MPS that is received (sent back up at once).
- stuff block: within BLOCK_GAP_SEC, a fast flight that heads back the way the
  attack came without rising, and the rally ends soon after.
- kill: the rally's last attack, not dug, within KILL_WINDOW_SEC of its end.
- ace: a short rally whose first flight (the serve) is fast, with nothing dug
  or attacked after it. Found but not yet a highlight (see `_rank`).

Pure Python over `ArcRow`s, like `rally_arcs`.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np

from ml.pipeline.intervals import Interval
from ml.pipeline.rally_arcs import ArcRow, Flights, features, in_play_probability, load_weights

ON_COURT = 0.2            # court_membership a flight needs to count
ATTACK_MPS = 8.0          # an attack is at least this fast
BIG_SPIKE_MPS = 11.0      # a big spike
MAX_ATTACK_RISE_M = 0.5   # an attack does not climb
MIN_ATTACK_DROP_M = 1.0   # and falls at least this far
SERVE_CLEAR_SEC = 2.0     # attacks start this long after the rally does
RECEIVE_GAP_SEC = 0.25    # a fall that a flight rises out of this soon was received
RECEIVE_RISE_M = 1.5
DIG_GAP_SEC = 1.2
DIG_RISE_M = 0.8
DIG_MPS = 12.0            # a received fall this fast is a dig
BLOCK_GAP_SEC = 0.35
BLOCK_MPS = 5.0
KILL_WINDOW_SEC = 2.5
ACE_MAX_SEC = 4.5
ACE_SERVE_MPS = 9.0
ACE_MAX_FLIGHTS = 4
DEFENCE_MIN_DIGS = 2

# Clip framing: the whole rally when it is short, else from the possession
# before the key play. Both pads are wider than the condensed game's: the
# reaction after a point is part of a highlight.
LONG_RALLY_SEC = 15.0
SETUP_SEC = 6.0
PAD_BEFORE = 1.0
PAD_AFTER = 2.0

HIGHLIGHT_MIN_SCORE = 0.5
CANDIDATE_SCORE = 0.45      # slow attacks and lone digs: listed only under a looser line
LABELLING_MIN_SCORE = 0.4  # the line that lists candidates and aces for labelling

# Plays map onto the clip action types the product has (`ActionType`); the
# play itself rides along in the detection's features.
ACTION_OF = {"kill": "spike", "spike": "spike", "block": "block", "ace": "serve", "defence": "dig"}


@dataclass
class RallyPlays:
    start: float
    end: float
    flights: list[ArcRow]
    attacks: list[ArcRow] = field(default_factory=list)
    digs: int = 0
    stuff_block: ArcRow | None = None
    kill: ArcRow | None = None
    ace: bool = False
    play: str = "rally"
    score: float = 0.0
    confidence: float = 0.0
    key_time: float | None = None
    rally_confidence: float = 1.0

    @property
    def max_attack_mps(self) -> float:
        return max((a.speed for a in self.attacks), default=0.0)


def _falls_fast(r: ArcRow) -> bool:
    return r.speed >= ATTACK_MPS and r.rise <= MAX_ATTACK_RISE_M and r.drop >= MIN_ATTACK_DROP_M


def _received(r: ArcRow, flights: list[ArcRow]) -> bool:
    """Something rises out of the end of this flight at once: a pass or a set."""
    return any(r.t1 - 0.1 <= f.t0 <= r.t1 + RECEIVE_GAP_SEC and f.rise >= RECEIVE_RISE_M
               for f in flights if f is not r)


def describe(rows: list[ArcRow], start: float, end: float, rally_confidence: float = 1.0) -> RallyPlays:
    """What happened in one rally. `rally_confidence` is how sure the rally
    model is that it was one (`rally_confidences`); it orders plays of a tier."""
    flights = sorted((r for r in rows if r.t1 >= start and r.t0 <= end and r.membership >= ON_COURT),
                     key=lambda r: r.t0)
    rp = RallyPlays(start, end, flights, rally_confidence=rally_confidence)
    falls = [r for r in flights if _falls_fast(r) and r.t0 - start >= SERVE_CLEAR_SEC]
    received = [r for r in falls if _received(r, flights)]
    rp.attacks = [r for r in falls if not any(r is q for q in received)]
    dug: set[int] = set()
    blocked: set[int] = set()
    for i, a in enumerate(rp.attacks):
        after = [r for r in flights if a.t1 - 0.05 <= r.t0 <= a.t1 + DIG_GAP_SEC and r is not a]
        if not after:
            continue
        nxt = after[0]
        if (nxt.t0 - a.t1 <= BLOCK_GAP_SEC and nxt.speed >= BLOCK_MPS and nxt.rise < MAX_ATTACK_RISE_M
                and nxt.dx * a.dx < 0 and end - nxt.t1 <= KILL_WINDOW_SEC):
            rp.stuff_block = nxt
            blocked.add(i)
        elif any(r.rise >= DIG_RISE_M for r in after):
            dug.add(i)
    rp.digs = len(dug) + sum(1 for r in received if r.speed >= DIG_MPS)
    last = len(rp.attacks) - 1
    if rp.attacks and last not in dug and last not in blocked and end - rp.attacks[-1].t1 <= KILL_WINDOW_SEC:
        rp.kill = rp.attacks[-1]
    if flights and end - start <= ACE_MAX_SEC:
        rp.ace = (flights[0].speed >= ACE_SERVE_MPS and len(flights) <= ACE_MAX_FLIGHTS
                  and not rp.attacks and not rp.digs)
    rp.play, rp.score, rp.confidence, rp.key_time = _rank(rp)
    return rp


def _strength(mps: float) -> float:
    return min(max((mps - ATTACK_MPS) / (BIG_SPIKE_MPS + 4.0 - ATTACK_MPS), 0.0), 1.0)


def _rank(rp: RallyPlays) -> tuple[str, float, float, float | None]:
    """Play; score in [0, 1], a highlight at HIGHLIGHT_MIN_SCORE or more; how
    surely the play is what it is called (the key attack's margin over the
    threshold, or the number of digs); and the key moment.

    Within a tier, plays order by how sure the rally model is that the rally
    was one, not by attack speed: for an attack by the camera's side, the
    speed measured is the set's fall, not the hit. On IMG_8955 the fastest
    "attack" was a ball thrown while players stood between points.
    """
    conf = min(max(rp.rally_confidence, 0.0), 1.0)
    if rp.kill is not None:
        k = _strength(rp.kill.speed)
        return "kill", 0.80 + 0.15 * conf + (0.05 if rp.digs else 0.0), 0.55 + 0.35 * k, rp.kill.t1
    if rp.max_attack_mps >= BIG_SPIKE_MPS:
        best = max(rp.attacks, key=lambda a: a.speed)
        k = _strength(best.speed)
        return "spike", 0.70 + 0.10 * conf, 0.55 + 0.35 * k, best.t1
    if rp.stuff_block is not None:
        return "block", 0.65, 0.55, rp.stuff_block.t0
    if rp.ace:
        # Not a highlight yet, so below HIGHLIGHT_MIN_SCORE: on test2-5 every
        # rally this called an ace (4) was outside every labelled rally, a ball
        # served or thrown in dead time, and the rally model deletes most real
        # 1-4s points before they get here. Needs a serve detector first.
        return "ace", 0.45, 0.55, rp.flights[0].t0
    if rp.digs >= DEFENCE_MIN_DIGS:
        return ("defence", 0.50 + 0.02 * min(rp.digs, 4), 0.55 + 0.35 * min(rp.digs, 4) / 4,
                rp.attacks[-1].t1 if rp.attacks else None)
    # Candidates, below HIGHLIGHT_MIN_SCORE: not highlights by default, but a
    # looser `min_score` lists them so people can label them and the line can
    # be fitted rather than set by hand.
    if rp.attacks:
        best = max(rp.attacks, key=lambda a: a.speed)
        return "spike", CANDIDATE_SCORE + 0.04 * _strength(best.speed), 0.55, best.t1
    if rp.digs:
        return "defence", CANDIDATE_SCORE - 0.03, 0.55, rp.attacks[-1].t1 if rp.attacks else None
    return "rally", 0.3 * min((rp.end - rp.start) / 20.0, 1.0), 0.0, None


def clip_window(rp: RallyPlays, duration: float) -> Interval:
    """The whole rally when short; else from the last flight that starts
    SETUP_SEC or more before the key play. Always to the rally's end."""
    start = rp.start
    if rp.end - rp.start > LONG_RALLY_SEC and rp.key_time is not None:
        setup = [r.t0 for r in rp.flights if r.t0 <= rp.key_time - SETUP_SEC]
        start = max(setup) if setup else max(rp.start, rp.key_time - SETUP_SEC)
    return max(0.0, start - PAD_BEFORE), min(duration, rp.end + PAD_AFTER)


def rally_confidences(fl: Flights, rallies: list[Interval], weights: dict | None = None) -> list[float]:
    """Median P(in play) over each rally: how sure the rally model is that it
    was one."""
    t, X, names = features(fl)
    p = in_play_probability(X, names, weights or load_weights())
    out = []
    for s, e in rallies:
        inside = p[(t >= s) & (t <= e)]
        out.append(float(np.median(inside)) if len(inside) else 0.0)
    return out


def highlight_detections(fl: Flights, rallies: list[Interval],
                         min_score: float = HIGHLIGHT_MIN_SCORE) -> list[dict[str, Any]]:
    """The highlights, best first, as `generate_clips` detections. A lower
    `min_score` (LABELLING_MIN_SCORE) also lists candidates, for labelling."""
    out: list[dict[str, Any]] = []
    for (s, e), conf in zip(rallies, rally_confidences(fl, rallies)):
        rp = describe(fl.rows, s, e, conf)
        if rp.score < min_score:
            continue
        cs, ce = clip_window(rp, fl.duration)
        action = ACTION_OF[rp.play]
        out.append({
            "start": cs,
            "end": ce,
            "action": action,
            "confidence": round(rp.confidence, 3),
            "labels": [action],
            "highlight_score": round(rp.score, 3),
            "features": {
                "play": rp.play,
                "rally_start": round(s, 2),
                "rally_end": round(e, 2),
                "key_time": None if rp.key_time is None else round(rp.key_time, 2),
                "attacks": len(rp.attacks),
                "max_attack_mps": round(rp.max_attack_mps, 1),
                "digs": rp.digs,
                "rally_confidence": round(conf, 3),
            },
        })
    out.sort(key=lambda d: -float(d["highlight_score"]))
    return out


def _mmss(t: float) -> str:
    return f"{int(t // 60)}:{t % 60:04.1f}"


def main(argv: list[str] | None = None) -> None:
    """Print a dense track's highlights: the by-eye check in ml/eval/README.md."""
    import argparse

    from ml.pipeline.ball_heatmap import HeatmapTrack
    from ml.pipeline.rally_arcs import flights_from_track, rallies

    ap = argparse.ArgumentParser(description="Play highlights of one dense track (CF-700).")
    ap.add_argument("track", help="an .npz from `python -m ml.pipeline.ball_heatmap track`")
    args = ap.parse_args(argv)
    tr = HeatmapTrack.load(args.track)
    fl = flights_from_track(tr.det, tr.fps, tr.width, tr.height, tr.nframes)
    found = rallies(fl)
    out = highlight_detections(fl, found)
    print(f"{len(found)} rallies, {len(out)} highlights")
    for d in out:
        f = d["features"]
        key = "-" if f["key_time"] is None else _mmss(f["key_time"])
        print(f"  {f['play']:8s} {d['highlight_score']:.2f}  clip {_mmss(d['start'])}-{_mmss(d['end'])}"
              f"  key {key}  attack {f['max_attack_mps']} m/s  digs {f['digs']}")


if __name__ == "__main__":
    main()
