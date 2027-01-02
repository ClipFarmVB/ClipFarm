"""
Ball flights from a dense heatmap track (CF-698): tracklets, arcs, a gravity
scale and the camera's own court.

Pure numpy, so `ml/tests` exercises it without OpenCV or onnxruntime.

1. **Tracklets.** `build_tracklets` links the per-frame blobs of
   `ball_heatmap.HeatmapTrack` greedily, frame by frame, predicting each open
   tracklet with constant velocity plus gravity. Every blob can start a
   tracklet, so a spare ball on the floor becomes its own (stationary)
   tracklet instead of capturing the game ball's track.
2. **Arcs.** Between two contacts a ball is in free flight: x linear in time,
   y quadratic. `segment_tracklet` splits each tracklet into the fewest such
   parabolas that fit within `ARC_TOL_FH` of the frame height (a dynamic
   programme over prefix sums, ~1s for a whole game). An arc's ends are
   contacts, bounces, or the tracker losing the ball.
3. **Scale.** The median vertical acceleration of long arcs is gravity, in
   px/s^2 at the depth the play happens, so `9.81 / g_px` converts pixels to
   metres for this video. No calibration and no court lines.
4. **The camera's court.** Each arc's predicted ball radius gives its depth
   (a ball of known size: depth/f = R / r) and, with its image x, its lateral
   position in metres. The camera's own court is the nearest dense cluster on
   that top-down map; neighbouring courts sit beside or behind it.
   `court_membership` scores an arc against it. Depth is one-sided: motion
   blur inflates a fast ball's predicted radius, which reads as *nearer*, so
   only "farther than the court" counts against an arc. Without radii (an
   older track) the gravity of the arc itself is the depth cue instead.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

import numpy as np

G = 9.81                 # m/s^2
BALL_RADIUS_M = 0.105    # a volleyball is ~21 cm across

# Linking (see build_tracklets).
P_MIN = 0.3              # blobs below this peak are ignored
P_NEW = 0.45             # a blob must reach this peak to start a tracklet
MAX_GAP_FRAMES = 4       # a tracklet closes after this many frames unseen
GATE_FH = 0.03           # base association radius, in frame heights
GATE_VEL = 1.5           # plus this many frames' worth of the tracklet's speed
GRAVITY_PRIOR_FH = 1.2   # gravity used in prediction, frame heights / s^2

# Arc segmentation (see segment_tracklet).
ARC_TOL_FH = 0.0035      # an arc fits its points within this rms, in frame heights
ARC_TOL_MIN_PX = 2.5
ARC_PENALTY = 3.0        # cost of one more arc
SKIP_COST = 1.0          # cost of dropping one point as an outlier
ARC_MIN_POINTS = 4
ARC_MAX_POINTS = 90
STATIONARY_FH = 0.03     # tracklets that never move this far are not flights

# Court model.
COURT_SIGMA_X_M = 3.5    # lateral spread of a court's arcs (a court is 9 m wide)
COURT_SIGMA_LNZ = 0.4    # spread in ln(depth)


@dataclass
class Tracklet:
    frames: list[int] = field(default_factory=list)
    xs: list[float] = field(default_factory=list)
    ys: list[float] = field(default_factory=list)
    peaks: list[float] = field(default_factory=list)
    radii: list[float] = field(default_factory=list)

    def arrays(self) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
        return (np.asarray(self.frames), np.asarray(self.xs, float), np.asarray(self.ys, float),
                np.asarray(self.peaks, float), np.asarray(self.radii, float))


@dataclass
class Arc:
    """One free flight. Times in seconds, positions in source pixels, image y
    grows downward (so a ball going up has vy0 < 0 and gravity gives ay > 0)."""
    t0: float
    t1: float
    n: int
    x0: float
    y0: float
    x1: float
    y1: float
    vx: float          # px/s
    vy0: float         # px/s at t0
    ay: float          # px/s^2
    y_apex: float      # smallest y of the fitted parabola within the arc
    rms: float         # px
    peak: float        # mean heatmap peak
    radius: float      # median predicted ball radius, px (0 when unknown)
    path_px: float     # length of the observed path, px

    @property
    def duration(self) -> float:
        return self.t1 - self.t0


def build_tracklets(det: np.ndarray, fps: float, height: int) -> list[Tracklet]:
    """Greedy online linking of det rows (frame, x, y, peak, area[, radius])."""
    det = det[det[:, 3] >= P_MIN]
    det = det[np.lexsort((-det[:, 3], det[:, 0]))]
    g = GRAVITY_PRIOR_FH * height / fps / fps  # px / frame^2
    has_r = det.shape[1] > 5
    active: list[dict] = []
    done: list[Tracklet] = []
    i, n = 0, len(det)
    while i < n:
        f = int(det[i, 0])
        j = i
        while j < n and int(det[j, 0]) == f:
            j += 1
        still = []
        for tr in active:
            if f - tr["last"] > MAX_GAP_FRAMES:
                done.append(tr["t"])
            else:
                still.append(tr)
        active = still
        used: set[int] = set()
        for row in det[i:j]:
            x, y, p = float(row[1]), float(row[2]), float(row[3])
            r = float(row[5]) if has_r else 0.0
            best, best_d = -1, math.inf
            for k, tr in enumerate(active):
                if k in used:
                    continue
                dt = f - tr["last"]
                vx, vy = tr["v"]
                fall = 0.5 * g * dt * dt if tr["n"] >= 3 else 0.0
                d = math.hypot(x - (tr["x"] + vx * dt), y - (tr["y"] + vy * dt + fall))
                gate = GATE_FH * height + GATE_VEL * math.hypot(vx, vy) * dt + (0.04 * height if tr["n"] < 3 else 0.0)
                if d < gate and d < best_d:
                    best, best_d = k, d
            if best >= 0:
                tr = active[best]
                dt = f - tr["last"]
                a = 0.6 if tr["n"] >= 2 else 1.0
                tr["v"] = (a * (x - tr["x"]) / dt + (1 - a) * tr["v"][0], a * (y - tr["y"]) / dt + (1 - a) * tr["v"][1])
                tr["x"], tr["y"], tr["last"], tr["n"] = x, y, f, tr["n"] + 1
                t = tr["t"]
                t.frames.append(f)
                t.xs.append(x)
                t.ys.append(y)
                t.peaks.append(p)
                t.radii.append(r)
                used.add(best)
            elif p >= P_NEW:
                active.append({"t": Tracklet([f], [x], [y], [p], [r]), "x": x, "y": y, "v": (0.0, 0.0),
                               "last": f, "n": 1})
                used.add(len(active) - 1)
        i = j
    done.extend(tr["t"] for tr in active)
    return done


def _fit_rms_all_starts(P: dict[str, np.ndarray], starts: np.ndarray, j: int) -> np.ndarray:
    """rms of the best x-linear / y-quadratic fit of points [i, j) for every i
    in `starts`, in closed form from prefix sums P."""
    d = {k: P[k][j] - P[k][starts] for k in P}
    m = d["1"]
    det2 = m * d["t2"] - d["t"] ** 2
    det2 = np.where(np.abs(det2) < 1e-12, 1e-12, det2)
    bx = (m * d["tx"] - d["t"] * d["x"]) / det2
    ax = (d["x"] - bx * d["t"]) / m
    ssx = d["x2"] - ax * d["x"] - bx * d["tx"]
    A = np.stack([np.stack([m, d["t"], d["t2"]], -1),
                  np.stack([d["t"], d["t2"], d["t3"]], -1),
                  np.stack([d["t2"], d["t3"], d["t4"]], -1)], -2) + np.eye(3) * 1e-9
    b = np.stack([d["y"], d["ty"], d["t2y"]], -1)
    c = np.linalg.solve(A, b[..., None])[..., 0]
    ssy = d["y2"] - (c * b).sum(-1)
    return np.sqrt((np.maximum(ssx, 0) + np.maximum(ssy, 0)) / m)


def segment_tracklet(t: np.ndarray, x: np.ndarray, y: np.ndarray, height: int) -> list[tuple[int, int]]:
    """Fewest parabolas covering the points: inclusive (i0, i1) index pairs.

    Cost = ARC_PENALTY per arc + 0.1 * n * (rms / tol)^2, each arc within tol;
    a point may be skipped as an outlier for SKIP_COST.
    """
    n = len(t)
    if n < ARC_MIN_POINTS:
        return []
    tol = max(ARC_TOL_MIN_PX, ARC_TOL_FH * height)
    tt = t - t[0]
    cols = {"1": np.ones(n), "t": tt, "t2": tt ** 2, "t3": tt ** 3, "t4": tt ** 4, "x": x, "tx": tt * x,
            "x2": x * x, "y": y, "ty": tt * y, "t2y": tt * tt * y, "y2": y * y}
    P = {k: np.concatenate([[0.0], np.cumsum(v)]) for k, v in cols.items()}
    best = np.full(n + 1, math.inf)
    best[0] = 0.0
    back = np.full(n + 1, -1, int)
    for j in range(1, n + 1):
        if best[j - 1] < math.inf:
            best[j] = best[j - 1] + SKIP_COST
            back[j] = -(j - 1) - 2  # a skip, encoded below -1
        if j < ARC_MIN_POINTS:
            continue
        starts = np.arange(max(0, j - ARC_MAX_POINTS), j - ARC_MIN_POINTS + 1)
        starts = starts[best[starts] < math.inf]
        if not len(starts):
            continue
        rms = _fit_rms_all_starts(P, starts, j)
        cost = np.where(rms <= tol, best[starts] + ARC_PENALTY + 0.1 * (j - starts) * (rms / tol) ** 2, math.inf)
        k = int(np.argmin(cost))
        if cost[k] < best[j]:
            best[j], back[j] = cost[k], int(starts[k])
    segs, j = [], n
    while j > 0:
        b = back[j]
        if b == -1:
            j -= 1
        elif b <= -2:
            j = -b - 2
        else:
            segs.append((int(b), j - 1))
            j = int(b)
    return segs[::-1]


def _arc(t: np.ndarray, x: np.ndarray, y: np.ndarray, p: np.ndarray, r: np.ndarray) -> Arc:
    tc = t - t[0]
    px = np.polyfit(tc, x, 1)
    py = np.polyfit(tc, y, 2)
    fit_y = np.polyval(py, tc)
    rms = float(np.sqrt(np.mean((x - np.polyval(px, tc)) ** 2 + (y - fit_y) ** 2)))
    return Arc(t0=float(t[0]), t1=float(t[-1]), n=len(t), x0=float(x[0]), y0=float(y[0]),
               x1=float(x[-1]), y1=float(y[-1]), vx=float(px[0]), vy0=float(py[1]), ay=float(2 * py[0]),
               y_apex=float(fit_y.min()), rms=rms, peak=float(p.mean()),
               radius=float(np.median(r)) if len(r) else 0.0,
               path_px=float(np.hypot(np.diff(x), np.diff(y)).sum()))


def arcs_from_tracklets(tracklets: list[Tracklet], fps: float, height: int, min_points: int = 6) -> list[Arc]:
    out = []
    for tr in tracklets:
        f, x, y, p, r = tr.arrays()
        if len(f) < min_points or math.hypot(np.ptp(x), np.ptp(y)) < STATIONARY_FH * height:
            continue
        t = f / fps
        for i0, i1 in segment_tracklet(t, x, y, height):
            sl = slice(i0, i1 + 1)
            out.append(_arc(t[sl], x[sl], y[sl], p[sl], r[sl] if len(r) == len(f) else np.zeros(0)))
    out.sort(key=lambda a: a.t0)
    return out


def gravity_px(arcs: list[Arc], min_points: int = 12, min_duration: float = 0.4) -> float | None:
    """Median ay of long arcs: this video's gravity in px/s^2, or None."""
    ays = [a.ay for a in arcs if a.n >= min_points and a.duration >= min_duration and a.ay > 0]
    return float(np.median(ays)) if len(ays) >= 10 else None


@dataclass
class Court:
    """The camera's own court on the top-down map: lateral centre (m) and
    centre in ln(depth) (depth in units of the focal length, so only
    differences matter)."""
    x_c: float
    lnz_c: float
    by_radius: bool
    width: int
    gravity: float | None


def _topdown(a: Arc, width: int, by_radius: bool, gravity: float | None) -> tuple[float, float] | None:
    xm = 0.5 * (a.x0 + a.x1) - width / 2
    if by_radius:
        if a.radius <= 0:
            return None
        return xm * BALL_RADIUS_M / a.radius, math.log(BALL_RADIUS_M / a.radius)
    if a.ay <= 0:
        return None
    # free fall on screen is f*g/Z px/s^2, so depth/f = g/ay
    return xm * G / a.ay, math.log(G / a.ay)


def find_court(arcs: list[Arc], width: int, height: int) -> Court | None:
    """The nearest dense cluster of arcs on the top-down map (None if too few).

    Density is a duration-weighted Gaussian kernel (2.5 m x 0.18 ln-depth).
    Of the peaks at least 35% as dense as the densest, take the nearest; of
    those within 25% of its depth (a court beside it can be level), the
    densest. Then re-centre on the arcs near it.
    """
    gravity = gravity_px(arcs)
    by_radius = sum(a.radius > 0 for a in arcs) >= 0.5 * max(len(arcs), 1)
    pts, wts = [], []
    for a in arcs:
        if a.n < 6 or (not by_radius and (a.n < 10 or a.duration < 0.33 or a.ay < 0.2 * height)):
            continue
        xz = _topdown(a, width, by_radius, gravity)
        if xz is not None and abs(xz[0]) < 40:
            pts.append(xz)
            wts.append(a.duration)
    if len(pts) < 20:
        return None
    P, w = np.array(pts), np.array(wts)
    xs = np.arange(-30.0, 30.01, 0.5)
    lzs = np.arange(P[:, 1].min() - 0.2, P[:, 1].max() + 0.2, 0.05)
    dens = (w[:, None, None]
            * np.exp(-0.5 * ((lzs[None, :, None] - P[:, 1, None, None]) / 0.18) ** 2
                     - 0.5 * ((xs[None, None, :] - P[:, 0, None, None]) / 2.5) ** 2)).sum(0)
    peaks = [(dens[i, j], lzs[i], xs[j])
             for i in range(1, len(lzs) - 1) for j in range(1, len(xs) - 1)
             if dens[i, j] > 0 and dens[i, j] >= dens[i - 1:i + 2, j - 1:j + 2].max()]
    vmax = max(v for v, _, _ in peaks)
    strong = [pk for pk in peaks if pk[0] >= 0.35 * vmax]
    lz_min = min(lz for _, lz, _ in strong)
    _, lz_c, x_c = max((pk for pk in strong if pk[1] <= lz_min + math.log(1.25)), key=lambda pk: pk[0])
    near = w * np.exp(-0.5 * (((P[:, 0] - x_c) / 2.0) ** 2 + ((P[:, 1] - lz_c) / 0.2) ** 2))
    if near.sum() > 0:
        x_c = float(np.average(P[:, 0], weights=near))
        lz_c = float(np.average(P[:, 1], weights=near))
    return Court(x_c=float(x_c), lnz_c=float(lz_c), by_radius=by_radius, width=width, gravity=gravity)


def court_membership(a: Arc, court: Court | None) -> float:
    """1 at the court's centre, falling to ~0 a few metres beside or behind it.
    0.5 when nothing can be said (no court, no depth cue for this arc)."""
    if court is None:
        return 0.5
    xz = _topdown(a, court.width, court.by_radius, court.gravity)
    if xz is None:
        return 0.5
    dz = max(0.0, xz[1] - court.lnz_c) / COURT_SIGMA_LNZ if court.by_radius else (xz[1] - court.lnz_c) / COURT_SIGMA_LNZ
    return float(math.exp(-0.5 * (((xz[0] - court.x_c) / COURT_SIGMA_X_M) ** 2 + dz * dz)))
