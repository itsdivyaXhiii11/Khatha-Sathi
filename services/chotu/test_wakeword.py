"""Offline wake-word detector tests (no model file or openwakeword needed)."""

from __future__ import annotations

import struct
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from wakeword import FRAME_SAMPLES, WakeWordDetector  # noqa: E402


class FakeModel:
    def __init__(self, scores):
        self.scores = scores
        self.frames = []

    def predict(self, frame):
        self.frames.append(frame)
        return {"hey_chotu": self.scores.pop(0) if self.scores else 0.0}


def pcm16(samples):
    return struct.pack(f"<{len(samples)}h", *samples)


class WakeWordDetectorTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.model_path = Path(self.tmp.name) / "hey_chotu.onnx"

    def tearDown(self):
        self.tmp.cleanup()

    def detector(self, scores, threshold=0.5):
        self.model_path.write_bytes(b"fake-onnx")
        model = FakeModel(scores)
        return WakeWordDetector(self.model_path, threshold=threshold, model_factory=lambda _p: model), model

    def test_unavailable_without_model_file(self):
        detector = WakeWordDetector(self.model_path)
        self.assertEqual(detector.status()["configured"], False)
        self.assertEqual(detector.detect_pcm16(pcm16([0] * FRAME_SAMPLES))["detected"], False)

    def test_detects_at_threshold(self):
        detector, model = self.detector([0.1, 0.9])
        result = detector.detect_pcm16(pcm16([100] * FRAME_SAMPLES * 2))
        self.assertTrue(result["configured"])
        self.assertTrue(result["detected"])
        self.assertEqual(result["score"], 0.9)
        self.assertEqual(len(model.frames), 2)

    def test_below_threshold_not_detected(self):
        detector, _ = self.detector([0.2])
        result = detector.detect_pcm16(pcm16([0] * FRAME_SAMPLES))
        self.assertFalse(result["detected"])
        self.assertEqual(result["score"], 0.2)

    def test_short_audio_scores_zero_without_frames(self):
        detector, model = self.detector([1.0])
        result = detector.detect_pcm16(pcm16([0] * 100))
        self.assertEqual(result["score"], 0.0)
        self.assertEqual(model.frames, [])

    def test_broken_model_factory_never_raises(self):
        self.model_path.write_bytes(b"fake-onnx")
        detector = WakeWordDetector(
            self.model_path,
            model_factory=lambda _p: (_ for _ in ()).throw(RuntimeError("boom")),
        )
        self.assertFalse(detector.status()["configured"])
        self.assertIn("boom", detector.status()["error"] or "")


if __name__ == "__main__":
    unittest.main()
