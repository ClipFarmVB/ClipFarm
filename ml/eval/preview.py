"""
Watch what detection does to a video, without encoding anything (CF-702).

Runs the pipeline's own detection on one video — ball track, contacts, rallies,
highlight scores, condense keep-windows — and writes an HTML page that plays the
original file and jumps to each result. Cutting clips and the condensed video is
most of a real run and tells you nothing about detection, so it is skipped.

The ball track is saved beside the video the first time. Later runs reuse it, so
trying a change to anything after tracking takes seconds.

Usage, from the repo root, with the worker's deps and env (the `eval` service,
or api/requirements.txt installed locally):

  # A video already uploaded to ClipFarm. Uses its cached track if there is one,
  # and otherwise tracks on Modal, which costs what a normal run's tracking does.
  python -m ml.eval.preview --r2-key raw/<game id>.mp4 --out previews/

  # The same video again, after changing detection. No R2, no Modal.
  python -m ml.eval.preview --video previews/<game id>.mp4

  # (With --video and no saved track yet, the tracker still runs: it checks the
  # R2 track cache, then tracks on local CPU, which needs ROBOFLOW_API_KEY and
  # took about 30 minutes for a 22-minute game. "No R2, no Modal" holds once the
  # track is saved.)

  # Settings are read as the worker reads them, so env vars try them out:
  CONDENSE_MODE=rules python -m ml.eval.preview --video previews/<game id>.mp4

This shows results; it does not score them. For numbers against human labels use
ml.eval.harness or ml.eval.visualize_deadtime.
"""
from __future__ import annotations

import argparse
import html
import json
import sys
import tempfile
from dataclasses import asdict, dataclass
from pathlib import Path
from urllib.parse import quote

REPO = Path(__file__).resolve().parents[2]

Interval = tuple[float, float]


@dataclass
class Rally:
    start: float
    end: float
    action: str
    score: float
    clipped: bool  # passed the highlight gate, so a real run would cut it


@dataclass
class Preview:
    duration: float
    rallies: list[Rally]
    keep: list[Interval]
    built_by: str
    contacts: int
    positions: int
    # Why a real run would ship no condensed video, or "" when it would ship one.
    no_condense: str = ""


def no_condense_reason(keep: list[Interval], abstained: bool, duration: float) -> str:
    """process_game_task's test for encoding a condensed cut, as a reason it would not."""
    from app.workers.tasks import CONDENSE_MIN_TRIM_FRACTION, _worth_condensing

    if not keep:
        return "no play found"
    if abstained:
        return "abstained: ball track too sparse to judge"
    if not _worth_condensing(sum(e - s for s, e in keep), duration):
        return f"trims under {CONDENSE_MIN_TRIM_FRACTION:.0%}"
    return ""


def _import_app() -> None:
    """Make `app` importable outside the containers, where api/ is not on the path."""
    try:
        import app.config  # noqa: F401
    except ModuleNotFoundError as err:
        if err.name not in ("app", "app.config"):
            raise
        sys.path.insert(0, str(REPO / "api"))


def track_path(video: Path) -> Path:
    return video.with_name(video.name + ".track.json")


def load_or_track(video: Path, r2_key: str, sample_every: int):
    """The ball track saved beside the video, or a fresh one, saved for next time."""
    from ml.pipeline.ball import (
        MODEL_ID, TRACKING_CACHE_VERSION, BallPosition, TrackedBall,
    )

    made_with = {"model": MODEL_ID, "version": TRACKING_CACHE_VERSION, "sample_every": sample_every}
    saved = track_path(video)
    if saved.exists():
        data = json.loads(saved.read_text())
        if data.get("made_with") == made_with:
            print(f"Using the ball track in {saved.name}")
            return TrackedBall(positions=[BallPosition(**p) for p in data["positions"]])
        print(f"{saved.name} was made by different tracking code; tracking again")

    from app.workers.tasks import _track_ball_cached

    with tempfile.TemporaryDirectory() as tmp:
        track = _track_ball_cached(video, Path(tmp), sample_every=sample_every, r2_key=r2_key)
    saved.write_text(json.dumps(
        {"made_with": made_with, "positions": [asdict(p) for p in track.positions]}
    ))
    return track


def detect(video: Path, r2_key: str = "") -> Preview:
    """process_game_task's detection stages on one video, minus pose.

    Pose only relabels the action on rallies already chosen, so leaving it out
    can change the action names here and never which rallies appear.
    """
    import cv2

    from app.config import settings
    from app.workers.tasks import _build_condense_windows
    from ml.pipeline.audio import compute_audio_energy, score_cheers
    from ml.pipeline.ball import contacts_to_rallies, filter_static_sites, find_contacts
    from ml.pipeline.dead_time import Abstained
    from ml.pipeline.score import score_highlights

    cap = cv2.VideoCapture(str(video))
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    frame_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    duration = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) / fps
    cap.release()
    if frame_h <= 0 or duration <= 0:
        raise SystemExit(f"Could not read {video} as a video")

    track = load_or_track(video, r2_key, max(1, round(fps / 3.0)))  # as process_game_task samples
    track = filter_static_sites(track, frame_h, enabled=settings.ball_static_site_filter_enabled)
    contacts = find_contacts(
        track, frame_height=frame_h,
        normalize=settings.ball_contact_scale_enabled,
        soft_scale=settings.ball_contact_soft_scale_enabled,
    )
    rallies = contacts_to_rallies(contacts, duration, frame_h)
    audio = compute_audio_energy(str(video))
    if audio is not None:
        rallies = score_cheers(rallies, *audio)
    rallies = score_highlights(str(video), rallies, use_clip=settings.clip_verify_enabled)

    positions = [
        {"time": p.time, "x": p.x, "y": p.y, "confidence": p.confidence} for p in track.positions
    ]
    keep, built_by = _build_condense_windows(
        settings.condense_mode, contacts, positions, duration, frame_h, settings,
    )
    gate = settings.highlight_score_threshold
    windows = [(float(s), float(e)) for s, e in keep]
    return Preview(
        duration=duration,
        rallies=[
            Rally(float(d["start"]), float(d["end"]), str(d["action"]),
                  float(d["highlight_score"]), d["highlight_score"] >= gate)
            for d in rallies
        ],
        keep=windows,
        built_by=built_by, contacts=len(contacts), positions=len(positions),
        no_condense=no_condense_reason(windows, isinstance(keep, Abstained), duration),
    )


def _ts(seconds: float) -> str:
    return f"{int(seconds) // 60}:{int(seconds) % 60:02d}"


def _blocks(spans: list[tuple[float, float, str, str]], duration: float) -> str:
    """One timeline row: (start, end, css class, tooltip) per block."""
    return "".join(
        f"<button class='b {cls}' data-t='{s:.2f}' title='{html.escape(tip, quote=True)}' "
        f"style='left:{100 * s / duration:.3f}%;width:{max(100 * (e - s) / duration, 0.15):.3f}%'>"
        "</button>"
        for s, e, cls, tip in spans
    )


def build_html(name: str, video_src: str, p: Preview) -> str:
    kept = sum(e - s for s, e in p.keep)
    clips = [r for r in p.rallies if r.clipped]
    rally_row = _blocks(
        [(r.start, r.end, "clip" if r.clipped else "low",
          f"{_ts(r.start)}-{_ts(r.end)} {r.action} score {r.score:.2f}") for r in p.rallies],
        p.duration,
    )
    keep_row = _blocks(
        [(s, e, "keep", f"{_ts(s)}-{_ts(e)} kept") for s, e in p.keep], p.duration,
    )
    if p.no_condense:
        condensed = (f"No condensed video ({html.escape(p.no_condense)}; {len(p.keep)} windows "
                     f"covering {_ts(kept)} of {_ts(p.duration)}, built by {html.escape(p.built_by)}).")
        keep_label = "Keep-windows (a real run would not encode these)"
        toggle = "disabled"
    else:
        condensed = (f"Condensed video keeps {_ts(kept)} of {_ts(p.duration)}\n"
                     f"({len(p.keep)} windows, built by {html.escape(p.built_by)}).")
        keep_label = "Kept in the condensed video"
        toggle = ""
    rows = "".join(
        f"<tr data-t='{r.start:.2f}' class='{'' if r.clipped else 'dim'}'>"
        f"<td><button data-t='{r.start:.2f}'>{_ts(r.start)}</button></td>"
        f"<td>{r.end - r.start:.0f} s</td><td>{html.escape(r.action)}</td>"
        f"<td>{r.score:.2f}</td><td>{'clip' if r.clipped else 'below the gate'}</td></tr>"
        for r in p.rallies
    )
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>Detection preview: {html.escape(name)}</title><style>
body{{font:14px/1.45 system-ui,sans-serif;max-width:1100px;margin:24px auto;
padding:0 16px;color:#1c1f26;background:#fff}}
h1{{font-size:18px;margin:0 0 4px}} .sub{{color:#5b6270;margin:0 0 14px}}
video{{width:100%;max-height:62vh;background:#000;border-radius:6px}}
.row{{position:relative;height:22px;background:#eceef2;border-radius:3px;margin:2px 0 8px;overflow:hidden}}
.lab{{font-size:12px;color:#5b6270}}
.b{{position:absolute;top:0;height:100%;border:0;padding:0;cursor:pointer}}
.clip{{background:#1f6feb}} .low{{background:#a9b4c4}} .keep{{background:#1a7f4b}}
.now{{position:absolute;top:0;width:2px;height:100%;background:#d1242f;pointer-events:none}}
table{{border-collapse:collapse;width:100%;margin-top:14px}}
td,th{{text-align:left;padding:4px 8px;border-bottom:1px solid #e3e6eb}}
.dim{{color:#6b7280}} td button{{font:inherit;color:#1f6feb;background:none;border:0;padding:0;
cursor:pointer;text-decoration:underline}}
</style></head><body>
<h1>{html.escape(name)}</h1>
<p class="sub">{len(clips)} clips from {len(p.rallies)} rallies. {condensed}
{p.contacts} contacts, {p.positions} ball positions.</p>
<video id="v" controls preload="metadata" src="{html.escape(video_src, quote=True)}"></video>
<p><label><input type="checkbox" id="skip" {toggle}> Play only what the condensed video keeps</label></p>
<div class="lab">Rallies (blue becomes a clip, grey scores too low)</div>
<div class="row">{rally_row}<i class="now"></i></div>
<div class="lab">{keep_label}</div>
<div class="row">{keep_row}<i class="now"></i></div>
<table><thead><tr>
<th>Start</th><th>Length</th><th>Action</th><th>Score</th><th>Result</th></tr></thead>
<tbody>{rows}</tbody></table>
<script>
const v=document.getElementById('v'),keep={json.dumps(p.keep)},skip=document.getElementById('skip');
document.querySelectorAll('button[data-t]').forEach(b=>b.onclick=()=>{{v.currentTime=+b.dataset.t;v.play();}});
v.ontimeupdate=()=>{{const t=v.currentTime;
document.querySelectorAll('.now').forEach(n=>n.style.left=(100*t/{p.duration:.3f})+'%');
if(!skip.checked||v.paused||v.seeking||keep.some(([s,e])=>t>=s-0.05&&t<e))return;
const next=keep.find(([s])=>s>t);if(next)v.currentTime=next[0];else v.pause();}};
</script></body></html>
"""


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description="Preview detection on a video without encoding it.")
    ap.add_argument("--video", type=Path, help="local video file")
    ap.add_argument("--r2-key", default="", help="R2 key of an uploaded video, e.g. raw/<game id>.mp4")
    ap.add_argument("--out", type=Path, default=Path("."), help="where --r2-key downloads to")
    args = ap.parse_args(argv)
    if not args.video and not args.r2_key:
        ap.error("give --video, --r2-key, or both")

    _import_app()
    video: Path = args.video or args.out / Path(args.r2_key).name
    if not video.exists():
        if not args.r2_key:
            raise SystemExit(f"{video} does not exist")
        from app.services import storage as s3

        video.parent.mkdir(parents=True, exist_ok=True)
        print(f"Downloading {args.r2_key} from R2...")
        s3.download_file(args.r2_key, video)

    preview = detect(video, args.r2_key)
    page = video.with_name(video.name + ".preview.html")
    page.write_text(build_html(video.name, quote(video.name), preview), encoding="utf-8")
    clips = sum(r.clipped for r in preview.rallies)
    condensed = f"no condensed video ({preview.no_condense})" if preview.no_condense else (
        f"{len(preview.keep)} keep-windows")
    print(f"{clips} clips from {len(preview.rallies)} rallies, {condensed}: {page}")


if __name__ == "__main__":
    main()
