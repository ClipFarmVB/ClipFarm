"""
Where a game's clips and condensed video get encoded (CF-691).

Two routes to the same files in R2: Modal, which encodes every segment side by
side, and this machine, one segment at a time. Modal is tried when the caller
says so, and whatever it does not deliver is encoded here, so an outage costs
time and never clips.

If the connection to Modal drops midway, containers still running may finish
uploading clips the worker then re-cuts under new ids. Those objects belong to
no row, so deleting the game leaves them in R2: rare, and only storage.
"""
from __future__ import annotations

import logging
import uuid
from pathlib import Path
from typing import Callable

from app.config import settings
from app.services import storage as s3

logger = logging.getLogger(__name__)

APP_NAME = "clipfarm-encode"

# How long the presigned URLs handed to Modal stay valid.
_URL_TTL = 3600

Progress = Callable[[float], None]


def _report(on_progress: Progress | None, fraction: float) -> None:
    """Reporting must never break the encode."""
    if on_progress is None:
        return
    try:
        on_progress(fraction)
    except Exception:
        logger.warning("Progress callback failed", exc_info=True)


def _row(game_id: uuid.UUID, clip_id: uuid.UUID, det: dict, clip_url: str, thumb_url: str | None) -> dict:
    return {
        "id": clip_id,
        "game_id": game_id,
        "action_type": det["action"],
        "confidence": det["confidence"],
        "highlight_score": det.get("highlight_score"),
        "start_time": det["start"],
        "end_time": det["end"],
        "clip_url": clip_url,
        "thumbnail_url": thumb_url,
        "labels": det.get("labels", []),
    }


def _clips_on_modal(
    r2_key: str, detections: list[dict], game_id: uuid.UUID, on_progress: Progress | None,
) -> dict[int, dict]:
    """Rows for the detections Modal cut, keyed by index. Never raises."""
    rows: dict[int, dict] = {}
    try:
        import modal

        video_url = s3.presign_url(r2_key, expires_in=_URL_TTL)
        ids = [uuid.uuid4() for _ in detections]
        jobs = [
            (
                i, video_url, det["start"], det["end"],
                s3.presign_put(s3.clip_key(game_id, ids[i]), "video/mp4", _URL_TTL),
                s3.presign_put(s3.thumbnail_key(game_id, ids[i]), "image/jpeg", _URL_TTL),
            )
            for i, det in enumerate(detections)
        ]
        fn = modal.Function.from_name(APP_NAME, "cut_clip")
        for result in fn.starmap(jobs, order_outputs=False, return_exceptions=True):
            if isinstance(result, BaseException):
                logger.warning("A clip failed on Modal (%s)", type(result).__name__)
                continue
            i = result["index"]
            thumb_key = s3.thumbnail_key(game_id, ids[i])
            rows[i] = _row(
                game_id, ids[i], detections[i],
                s3.public_url(s3.clip_key(game_id, ids[i])),
                s3.public_url(thumb_key) if result["thumb_ok"] else None,
            )
            _report(on_progress, len(rows) / len(detections))
    except Exception as err:
        logger.warning("Modal clip cutting stopped (%s) — cutting the rest here", err)
    return rows


def _clips_here(
    local_video: Path, detections: list[dict], game_id: uuid.UUID, tmp: Path,
    on_progress: Progress | None,
) -> list[dict]:
    """Cut on this machine, then upload."""
    from ml.pipeline.clip import generate_clips

    # Cutting is the bulk of the span, uploads the tail.
    clips = generate_clips(
        str(local_video), detections, tmp,
        on_progress=lambda f: _report(on_progress, f * 0.7),
        threads=settings.ffmpeg_threads,
    )
    rows = []
    for n, cd in enumerate(clips, start=1):
        clip_id = uuid.uuid4()
        clip_url = s3.upload_file(cd["clip_path"], s3.clip_key(game_id, clip_id), "video/mp4")
        thumb_url = None
        if cd.get("thumb_path"):
            thumb_url = s3.upload_file(
                cd["thumb_path"], s3.thumbnail_key(game_id, clip_id), "image/jpeg",
            )
        rows.append(_row(game_id, clip_id, cd, clip_url, thumb_url))
        _report(on_progress, 0.7 + 0.3 * n / len(clips))
    return rows


def cut_and_upload_clips(
    local_video: Path, r2_key: str, detections: list[dict], game_id: uuid.UUID, tmp: Path,
    *, use_modal: bool, on_progress: Progress | None = None,
) -> list[dict]:
    """Cut and upload a clip and thumbnail per detection; return the clip rows.

    A detection neither route can cut is left out, as it always was.
    """
    if not detections:
        return []
    done = _clips_on_modal(r2_key, detections, game_id, on_progress) if use_modal else {}
    left = [det for i, det in enumerate(detections) if i not in done]
    if use_modal:
        logger.info("Clips cut on Modal: %d of %d", len(done), len(detections))
    rows = list(done.values())
    if left:
        base = len(done) / len(detections)
        rows += _clips_here(
            local_video, left, game_id, tmp,
            lambda f: _report(on_progress, base + (1 - base) * f),
        )
    return sorted(rows, key=lambda r: r["start_time"])


def build_and_upload_condensed(
    local_video: Path, r2_key: str, windows: list[tuple[float, float]], game_id: uuid.UUID,
    tmp: Path, *, use_modal: bool, on_progress: Progress | None = None,
) -> tuple[str, float]:
    """Encode, stitch and upload the condensed video; return (url, duration)."""
    key = s3.condensed_key(game_id)
    if use_modal:
        try:
            import modal

            fn = modal.Function.from_name(APP_NAME, "build_condensed")
            duration = fn.remote(
                s3.presign_url(r2_key, expires_in=_URL_TTL),
                [(float(start), float(end)) for start, end in windows],
                s3.presign_put(key, "video/mp4", _URL_TTL),
            )
            logger.info("Condensed video built on Modal")
            return s3.public_url(key), duration
        except Exception as err:
            logger.warning("Modal condensing failed (%s) — condensing here", err)

    from ml.pipeline.clip import generate_condensed_video

    path, duration = generate_condensed_video(
        str(local_video), windows, tmp,
        on_progress=on_progress, threads=settings.ffmpeg_threads,
    )
    return s3.upload_file(path, key, "video/mp4"), duration
