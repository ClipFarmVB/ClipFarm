"""CF-698: the local heatmap tracker's file format and blob extraction.

The model itself needs onnxruntime and a downloaded file, so it is not run
here; `blobs` needs OpenCV, which ml/tests does not install, so its test skips
without it.
"""
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from ml.pipeline import ball_heatmap as bh  # noqa: E402


def test_a_track_round_trips_through_its_file(tmp_path):
    det = np.array([[0, 10.5, 20.25, 0.9, 12, 18.0], [3, 11.0, 19.0, 0.5, 8, 17.5]], np.float32)
    bh.HeatmapTrack(30.0, 1920, 1080, 100, det).save(tmp_path / "t.npz")
    back = bh.HeatmapTrack.load(tmp_path / "t.npz")
    assert (back.fps, back.width, back.height, back.nframes) == (30.0, 1920, 1080, 100)
    assert back.duration == pytest.approx(100 / 30)
    np.testing.assert_array_equal(back.det, det)


def test_a_track_from_another_version_is_refused(tmp_path):
    np.savez_compressed(tmp_path / "old.npz", fps=30.0, width=1, height=1, nframes=0,
                        det=np.zeros((0, 6), np.float32), version=bh.HEATMAP_TRACK_VERSION + 1)
    with pytest.raises(ValueError, match="version"):
        bh.HeatmapTrack.load(tmp_path / "old.npz")


def test_every_blob_is_kept_with_its_peak_and_radius():
    pytest.importorskip("cv2")
    hm = np.zeros((bh.IN_H, bh.IN_W), np.float32)
    hm[100:103, 200:203] = 0.9   # the game ball
    hm[250:252, 40:42] = 0.5     # a spare on the floor
    hm[10, 10] = 0.2             # below threshold
    rmap = np.full_like(hm, 0.01)
    found = sorted(bh.blobs(hm, rmap), key=lambda b: -b[2])
    assert len(found) == 2
    x, y, peak, area, r = found[0]
    assert (x, y, peak, area) == pytest.approx((201.0, 101.0, 0.9, 9.0))
    assert r == pytest.approx(0.01)


def test_a_missing_model_says_how_to_get_it(tmp_path):
    with pytest.raises(FileNotFoundError, match="fetch"):
        bh.track_video(tmp_path / "v.mp4", tmp_path / "missing.onnx")
