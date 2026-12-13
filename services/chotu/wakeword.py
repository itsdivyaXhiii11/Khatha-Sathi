"""Offline "Hey Chotu" wake-word detection (openWakeWord).

Audio never leaves the machine: the browser streams 16 kHz mono PCM16 chunks to the
local service and scoring happens here. Detection is unavailable (never raises) until
both are present:

- the ``openwakeword`` package (``pip install openwakeword onnxruntime``), and
- a custom ``hey_chotu.onnx`` model at ``WAKE_MODEL_PATH`` (.local/chotu/wake/),
  trained from the owner's own voice clips — see ``wake_word/train_wakeword.py``.

Until then the app keeps using the browser Web Speech wake phrase.
"""

from __future__ import annotations

import os
import struct
import threading
from array import array
from pathlib import Path
from typing import Any, Callable

FRAME_SAMPLES = 1280  # 80 ms at 16 kHz — the frame size openWakeWord expects
SAMPLE_RATE = 16000


def _default_threshold() -> float:
    try:
        return min(1.0, max(0.0, float(os.getenv("CHOTU_WAKE_THRESHOLD", "0.5"))))
    except ValueError:
        return 0.5


def _load_openwakeword(model_path: Path):
    from openwakeword.model import Model

    return Model(wakeword_models=[str(model_path)])


class WakeWordDetector:
    """Scores PCM16 audio chunks against a custom hey_chotu ONNX model."""

    def __init__(
        self,
        model_path: Path,
        threshold: float | None = None,
        model_factory: Callable[[Path], Any] | None = None,
    ) -> None:
        self.model_path = Path(model_path)
        self.threshold = _default_threshold() if threshold is None else threshold
        self._factory = model_factory or _load_openwakeword
        self._model: Any = None
        self._load_error: str | None = None
        self._lock = threading.Lock()

    # -- status ------------------------------------------------------------
    def _ensure_model(self) -> bool:
        if self._model is not None:
            return True
        if self._load_error is not None or not self.model_path.is_file():
            return False
        with self._lock:
            if self._model is not None:
                return True
            try:
                self._model = self._factory(self.model_path)
            except Exception as exc:  # missing package / bad model: stay unavailable
                self._load_error = f"{type(exc).__name__}: {exc}"
                return False
        return True

    def status(self) -> dict[str, Any]:
        configured = self.model_path.is_file() and self._ensure_model()
        return {
            "configured": configured,
            "model_present": self.model_path.is_file(),
            "backend": "openwakeword" if configured else None,
            "threshold": self.threshold,
            "sample_rate": SAMPLE_RATE,
            "error": self._load_error,
        }

    # -- scoring ------------------------------------------------------------
    def detect_pcm16(self, data: bytes) -> dict[str, Any]:
        """Score one chunk of 16 kHz mono PCM16. Returns the best score seen."""
        if not self.model_path.is_file():
            return {"configured": False, "detected": False, "score": 0.0}
        if not self._ensure_model():
            return {"configured": False, "detected": False, "score": 0.0, "error": self._load_error}

        samples = array("h")
        usable = len(data) - (len(data) % 2)
        samples.frombytes(data[:usable])
        if struct.pack("=h", 1) != struct.pack("<h", 1):  # big-endian host safeguard
            samples.byteswap()

        best = 0.0
        for start in range(0, len(samples) - FRAME_SAMPLES + 1, FRAME_SAMPLES):
            frame = self._as_frame(samples[start : start + FRAME_SAMPLES])
            try:
                scores = self._model.predict(frame) or {}
            except Exception as exc:  # a scoring failure must not crash the service
                self._load_error = f"{type(exc).__name__}: {exc}"
                return {"configured": False, "detected": False, "score": round(best, 4), "error": self._load_error}
            for value in scores.values():
                try:
                    best = max(best, float(value))
                except (TypeError, ValueError):
                    continue
        return {
            "configured": True,
            "detected": best >= self.threshold,
            "score": round(best, 4),
            "threshold": self.threshold,
        }

    @staticmethod
    def _as_frame(frame: array):
        try:
            import numpy as np

            return np.array(frame, dtype=np.int16)
        except Exception:
            return list(frame)
