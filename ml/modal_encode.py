"""
Modal CPU deployment for clip cutting and the condensed video (CF-691).

Encoding was ~94% of processing time on the 2-vCPU production box, because it
cut every clip and keep-window one after another. Each is independent, so here
they run side by side. Measured on the game from CF-691 (31 min of 1080p60, 42
clips, 59 windows, 13.3 min kept), uploads included and the two stages in turn
as the worker runs them: 60-79 s over three runs, billed $0.11 with SCALEDOWN
as below. Encoding alone took ~30 s at cpu=4, ~40 s at cpu=2, and no less at
cpu=8.

The ffmpeg command lines are ml.pipeline.clip's own, so this changes where the
work runs and not what comes out.

Video arrives by presigned R2 URL and results leave by presigned PUT, as in
`modal_app.py` and `modal_pose.py`: R2 credentials stay in the worker. ffmpeg
seeks the source URL with range requests, so each container reads roughly the
footage it encodes instead of the whole game.

Deploy, then set MODAL_ENCODE_ENABLED=true for the worker:
    modal deploy ml/modal_encode.py
"""
import modal

APP_NAME = "clipfarm-encode"

app = modal.App(APP_NAME)

image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg")
    .pip_install("ffmpeg-python==0.2.0", "requests")
    .add_local_python_source("ml")
)

CPU = 4  # physical cores, so 8 vCPUs
THREADS = 8
# Caps one deployment's fan-out, and with it the spend a burst of games can
# reach. Extra segments queue.
MAX_CONTAINERS = 50
# Seconds an idle container is kept, and billed. At Modal's default of 60, fifty
# of them idling after a game cost as much as the encoding did.
SCALEDOWN = 2
# A keep-window has no maximum length; a long 4K one still has to fit.
TIMEOUT = 1800


def _put(path, url: str, content_type: str) -> None:
    """Upload to a presigned PUT. The type is part of what was signed."""
    import requests

    with open(path, "rb") as f:
        r = requests.put(url, data=f, headers={"Content-Type": content_type}, timeout=(30, 600))
    if not r.ok:
        # Not raise_for_status(): its message carries the signed URL.
        raise RuntimeError(f"Upload failed with HTTP {r.status_code}")


@app.function(
    image=image, cpu=CPU, memory=2048, timeout=TIMEOUT, retries=1, max_containers=MAX_CONTAINERS,
    scaledown_window=SCALEDOWN,
)
def cut_clip(
    index: int, video_url: str, start: float, end: float, clip_put_url: str, thumb_put_url: str,
) -> dict:
    """Cut one clip and its thumbnail and upload both.

    `index` is echoed back, since the caller takes results as they finish. A
    missing thumbnail is reported, not raised, as in generate_clips.
    """
    import logging
    import tempfile
    from pathlib import Path

    from ml.pipeline.clip import encode_clip, extract_thumbnail

    with tempfile.TemporaryDirectory() as tmp:
        clip, thumb = Path(tmp) / "clip.mp4", Path(tmp) / "thumb.jpg"
        encode_clip(video_url, clip, start, end, THREADS)
        _put(clip, clip_put_url, "video/mp4")
        try:
            extract_thumbnail(video_url, thumb, start + (end - start) / 2, THREADS)
            _put(thumb, thumb_put_url, "image/jpeg")
            thumb_ok = True
        except Exception:
            logging.getLogger(__name__).warning("Thumbnail failed for clip %d", index)
            thumb_ok = False
    return {"index": index, "thumb_ok": thumb_ok}


@app.function(
    image=image, cpu=CPU, memory=2048, timeout=TIMEOUT, retries=1, max_containers=MAX_CONTAINERS,
    scaledown_window=SCALEDOWN,
)
def cut_part(index: int, video_url: str, start: float, end: float) -> tuple[int, bytes]:
    """Encode one keep-window and hand the bytes to build_condensed."""
    import tempfile
    from pathlib import Path

    from ml.pipeline.clip import encode_part

    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "part.mp4"
        encode_part(video_url, out, start, end, THREADS)
        return index, out.read_bytes()


@app.function(image=image, cpu=1, memory=2048, timeout=3600)
def build_condensed(video_url: str, windows: list[tuple[float, float]], put_url: str) -> float:
    """Encode every keep-window in parallel, stitch them in order, upload.

    Returns the duration in seconds once the upload has landed. A plain call
    rather than a generator like `track_ball_stream`: Modal 1.5 deprecates
    generator functions, and this takes well under a minute, so the bar loses
    little by holding still.

    Any window failing (after its retry) fails the whole call. Skipping it
    would silently drop a rally over what may be a container problem; the
    worker falls back to generate_condensed_video, which skips only windows
    ffmpeg itself cannot cut.
    """
    import tempfile
    from pathlib import Path

    kept = sum(end - start for start, end in windows)
    with tempfile.TemporaryDirectory() as tmp:
        paths = [Path(tmp) / f"part_{i:04d}.mp4" for i in range(len(windows))]
        jobs = [(i, video_url, start, end) for i, (start, end) in enumerate(windows)]
        for index, data in cut_part.starmap(jobs, order_outputs=False):
            paths[index].write_bytes(data)

        from ml.pipeline.clip import stitch_parts

        out = Path(tmp) / "condensed.mp4"
        duration = stitch_parts(paths, out, fallback_duration=kept)
        _put(out, put_url, "video/mp4")
    return duration
