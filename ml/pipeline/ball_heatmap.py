"""
Local ball tracking with an open-weight heatmap model (CF-698).

The production tracker is RF-DETR on Modal at ~3 samples/s, one detection per
sample. That is too sparse to see a ball flight (a spike crosses the court in
~0.3s) and it locks onto parked spare balls: on IMG_8955, 75% of its positions
sit in three 8-px cells, and the 3:14-3:27 rally was never seen. This module
runs a small heatmap model on the worker's own CPU — or CoreML on Apple
silicon — at the video's full frame rate, with no Modal call.

**The model.** VballNetV4c from asigatchov/fast-volleyball-tracking-inference
(MIT). Input: 9 consecutive grayscale frames, 512x288, scaled to [0, 1].
Output: per frame, a ball heatmap and a radius map (radius as a fraction of
the frame width). About 1 MB of ONNX; ~250 frames/s on an M4 with CoreML, so a
12-minute game at 30 fps tracks in about 80s. The weights are NOT committed:
`python -m ml.pipeline.ball_heatmap fetch` downloads the pinned file and
checks its sha256 (`MODEL_URL`, `MODEL_SHA256`).

**Every blob, not the best one.** A frame can hold several balls — a spare on
the floor, a neighbouring court's game. Keeping only the argmax is how the
Modal path locks onto spares, so `track_video` keeps every connected blob
above `BLOB_THRESHOLD` with its peak and its predicted radius, and leaves the
choice to the linker in `ball_arcs`. The radius is a depth cue that does not
depend on the ball's motion: it is what tells the camera's own court from the
courts beside and behind it.

onnxruntime and cv2 are imported lazily, inside the functions that run the
model, so the module imports with numpy alone, like `ball.py`.
"""
from __future__ import annotations

import hashlib
import json
import logging
import subprocess
import sys
import time
import urllib.request
from dataclasses import dataclass
from pathlib import Path

import numpy as np

logger = logging.getLogger(__name__)

MODEL_FILE = "VballNetV4c_seq9_grayscale_20260908_213829.onnx"
MODEL_URL = (
    "https://raw.githubusercontent.com/asigatchov/fast-volleyball-tracking-inference/"
    "c3864156a4dfbd5af3f00f427ab0fc4bfe7af5b5/models/" + MODEL_FILE
)
MODEL_SHA256 = "8eea11cc5c881fa008ec55b0f5732ab79f2e0e1833d7f586e680f3aaa98e4b8c"
# Where `fetch` puts the file and `track_video` looks for it by default.
# Gitignored (`ml/models/`); `track_video`'s model_path (`track --model`) overrides it.
DEFAULT_MODEL_PATH = Path(__file__).resolve().parents[1] / "models" / MODEL_FILE

IN_W, IN_H, SEQ = 512, 288, 9
# Blobs below this peak are dropped at the source. The linker raises its own
# bar to start a track (ball_arcs.P_NEW); this one only bounds the file size.
BLOB_THRESHOLD = 0.3

# Bump when a change alters the detections a given video produces, so a cached
# track from older code is never replayed (the lesson of TRACKING_CACHE_VERSION
# in ball.py).
HEATMAP_TRACK_VERSION = 1

# det columns
FRAME, X, Y, PEAK, AREA, RADIUS = range(6)


@dataclass
class HeatmapTrack:
    """Every blob of every frame. `det` rows: frame, x, y, peak, area, radius,
    with x, y and radius in source pixels and area in model pixels."""
    fps: float
    width: int
    height: int
    nframes: int
    det: np.ndarray

    @property
    def duration(self) -> float:
        return self.nframes / self.fps if self.fps > 0 else 0.0

    def save(self, path: Path) -> None:
        np.savez_compressed(path, fps=self.fps, width=self.width, height=self.height,
                            nframes=self.nframes, det=self.det.astype(np.float32),
                            version=HEATMAP_TRACK_VERSION)

    @classmethod
    def load(cls, path: Path) -> HeatmapTrack:
        z = np.load(path)
        if int(z["version"]) != HEATMAP_TRACK_VERSION:
            raise ValueError(f"{path}: heatmap track version {int(z['version'])}, "
                             f"this code writes {HEATMAP_TRACK_VERSION}")
        return cls(float(z["fps"]), int(z["width"]), int(z["height"]), int(z["nframes"]),
                   np.asarray(z["det"], dtype=np.float32).reshape(-1, 6))


def probe(video: Path) -> tuple[int, int, float, float]:
    """width, height, fps, duration of the first video stream."""
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
         "stream=width,height,r_frame_rate:format=duration", "-of", "json", str(video)],
        check=True, capture_output=True, text=True).stdout
    info = json.loads(out)
    st = info["streams"][0]
    num, den = st["r_frame_rate"].split("/")
    return int(st["width"]), int(st["height"]), float(num) / float(den), float(info["format"]["duration"])


def _frames(video: Path, fps: float | None):
    """Yield every frame as uint8 IN_H x IN_W grayscale, optionally resampled."""
    vf = f"scale={IN_W}:{IN_H}" + (f",fps={fps}" if fps else "")
    cmd = ["ffmpeg", "-nostdin", "-loglevel", "error", "-i", str(video), "-vf", vf,
           "-f", "rawvideo", "-pix_fmt", "gray", "-"]
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE)
    assert p.stdout is not None
    size = IN_W * IN_H
    try:
        while True:
            buf = p.stdout.read(size)
            if len(buf) < size:
                break
            yield np.frombuffer(buf, np.uint8).reshape(IN_H, IN_W)
    finally:
        p.stdout.close()
        p.wait()


def blobs(heatmap: np.ndarray, radius_map: np.ndarray | None, threshold: float = BLOB_THRESHOLD
          ) -> list[tuple[float, float, float, float, float]]:
    """Every 8-connected blob above `threshold`: (x, y, peak, area, radius) in
    model pixels, x/y the heatmap-weighted centroid, radius the radius map's
    value at the blob's peak as a fraction of the frame width (0 without one)."""
    import cv2

    mask = (heatmap > threshold).astype(np.uint8)
    if not mask.any():
        return []
    n, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    out = []
    for i in range(1, n):
        ys, xs = np.nonzero(labels == i)
        w = heatmap[ys, xs]
        k = int(np.argmax(w))
        r = float(radius_map[ys[k], xs[k]]) if radius_map is not None else 0.0
        out.append((float((xs * w).sum() / w.sum()), float((ys * w).sum() / w.sum()),
                    float(w[k]), float(stats[i, cv2.CC_STAT_AREA]), r))
    return out


def _session(model_path: Path, provider: str):
    import onnxruntime as ort

    available = ort.get_available_providers()
    if provider == "auto":
        provider = "coreml" if "CoreMLExecutionProvider" in available else "cpu"
    providers = (["CoreMLExecutionProvider", "CPUExecutionProvider"] if provider == "coreml"
                 else ["CPUExecutionProvider"])
    opts = ort.SessionOptions()
    opts.log_severity_level = 3  # CoreML's per-node capability chatter is noise
    return ort.InferenceSession(str(model_path), opts, providers=providers)


def track_video(video: Path, model_path: Path | None = None, threshold: float = BLOB_THRESHOLD,
                provider: str = "auto", max_fps: float = 30.0) -> HeatmapTrack:
    """Run the heatmap model over every frame (resampled to `max_fps` when the
    source is faster: the model was trained near 30 fps, and 60 fps doubles the
    cost for no new flights)."""
    model_path = Path(model_path or DEFAULT_MODEL_PATH)
    if not model_path.exists():
        raise FileNotFoundError(
            f"{model_path} missing: run `python -m ml.pipeline.ball_heatmap fetch`, "
            "or pass the file's path (`track --model`)")
    width, height, src_fps, _ = probe(video)
    fps = min(src_fps, max_fps)
    sess = _session(model_path, provider)
    name = sess.get_inputs()[0].name
    sx, sy = width / IN_W, height / IN_H
    rows: list[tuple[float, ...]] = []
    batch: list[np.ndarray] = []
    first = 0
    nframes = 0
    t0 = time.monotonic()

    def run(batch: list[np.ndarray], first: int) -> None:
        x = np.stack(batch, 0)[None].astype(np.float32) / 255.0
        if len(batch) < SEQ:  # the tail: repeat the last frame, drop its outputs
            x = np.concatenate([x, np.repeat(x[:, -1:], SEQ - len(batch), axis=1)], axis=1)
        out = sess.run(None, {name: x})[0][0]
        has_radius = out.shape[0] >= 2 * SEQ
        for k in range(len(batch)):
            rmap = out[SEQ + k] if has_radius else None
            for bx, by, peak, area, r in blobs(out[k], rmap, threshold):
                rows.append((first + k, bx * sx, by * sy, peak, area, r * width))

    for frame in _frames(video, fps if fps < src_fps - 0.5 else None):
        batch.append(frame)
        nframes += 1
        if len(batch) == SEQ:
            run(batch, first)
            first += SEQ
            batch = []
    if batch:
        run(batch, first)
    det = np.array(rows, np.float32).reshape(-1, 6)
    logger.info("heatmap track: %d frames in %.1fs, %d blobs", nframes, time.monotonic() - t0, len(det))
    return HeatmapTrack(fps=fps, width=width, height=height, nframes=nframes, det=det)


def fetch(dest: Path = DEFAULT_MODEL_PATH) -> Path:
    """Download the pinned model file and verify its sha256."""
    dest = Path(dest)
    if dest.exists() and hashlib.sha256(dest.read_bytes()).hexdigest() == MODEL_SHA256:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(MODEL_URL, timeout=60) as r:  # noqa: S310 - pinned https URL
        data = r.read()
    digest = hashlib.sha256(data).hexdigest()
    if digest != MODEL_SHA256:
        raise ValueError(f"{MODEL_URL}: sha256 {digest}, expected {MODEL_SHA256}")
    dest.write_bytes(data)
    return dest


def main(argv: list[str] | None = None) -> None:
    import argparse

    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0] if __doc__ else None)
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch", help="download the pinned model and check its sha256")
    f.add_argument("--dest", type=Path, default=DEFAULT_MODEL_PATH)
    t = sub.add_parser("track", help="track one video into an .npz")
    t.add_argument("video", type=Path)
    t.add_argument("out", type=Path)
    t.add_argument("--model", type=Path, default=None)
    t.add_argument("--provider", choices=("auto", "coreml", "cpu"), default="auto")
    args = ap.parse_args(argv)
    if args.cmd == "fetch":
        print(fetch(args.dest))
    else:
        logging.basicConfig(level=logging.INFO)
        track = track_video(args.video, args.model, provider=args.provider)
        track.save(args.out)
        print(f"{args.out}: {track.nframes} frames, {len(track.det)} blobs")


if __name__ == "__main__":
    main(sys.argv[1:])
