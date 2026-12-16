"""Local ECAPA-TDNN voice profile verification for the Chotu companion service.

This module is intentionally lazy-loaded by the HTTP server so that ordinary health checks
do not pay the PyTorch/SpeechBrain startup cost.
"""

from __future__ import annotations

from math import gcd
from pathlib import Path
from typing import Iterable

import numpy as np
import soundfile as sf
import torch
import torch.nn.functional as F
from scipy.signal import resample_poly
from speechbrain.inference.speaker import SpeakerRecognition
from speechbrain.utils.fetching import LocalStrategy

from paths import OWNER_PROFILE, SPEAKER_MODEL_DIR, VOICE_PROFILES

TARGET_SAMPLE_RATE = 16_000
DEFAULT_THRESHOLD = 0.55

_model = None


def model_ready() -> bool:
    return SPEAKER_MODEL_DIR.exists()


def profile_ready() -> bool:
    return OWNER_PROFILE.is_file()


def load_audio(audio_path: str | Path):
    path = Path(audio_path)
    audio, sample_rate = sf.read(str(path), dtype="float32", always_2d=True)
    audio = np.mean(audio, axis=1)
    if sample_rate != TARGET_SAMPLE_RATE:
        common = gcd(int(sample_rate), TARGET_SAMPLE_RATE)
        audio = resample_poly(audio, TARGET_SAMPLE_RATE // common, int(sample_rate) // common)
    waveform = torch.tensor(audio, dtype=torch.float32).unsqueeze(0)
    return waveform


def _load_model():
    global _model
    if _model is None:
        # First use downloads the ECAPA checkpoint from the HF hub into
        # SPEAKER_MODEL_DIR (one-time, ~90MB, needs network once). After
        # that it loads fully offline from the local directory.
        SPEAKER_MODEL_DIR.mkdir(parents=True, exist_ok=True)
        _model = SpeakerRecognition.from_hparams(
            source="speechbrain/spkrec-ecapa-voxceleb",
            savedir=str(SPEAKER_MODEL_DIR),
            run_opts={"device": "cpu"},
            local_strategy=LocalStrategy.COPY,
        )
    return _model


def _normalise(vector: torch.Tensor) -> torch.Tensor:
    return F.normalize(vector.squeeze().cpu(), p=2, dim=0)


def embedding_for(audio_path: str | Path) -> torch.Tensor:
    model = _load_model()
    waveform = load_audio(audio_path)
    with torch.no_grad():
        embedding = model.encode_batch(waveform)
    return _normalise(embedding)


def verify_audio(audio_path: str | Path, threshold: float = DEFAULT_THRESHOLD) -> dict:
    if not profile_ready():
        raise FileNotFoundError("No owner voice profile is enrolled yet")
    profile = torch.load(OWNER_PROFILE, map_location="cpu", weights_only=True)
    owner = _normalise(profile["owner_embedding"])
    candidate = embedding_for(audio_path)
    score = float(F.cosine_similarity(owner.unsqueeze(0), candidate.unsqueeze(0)).item())
    return {
        "accepted": score >= float(threshold),
        "score": round(score, 4),
        "threshold": float(threshold),
        "profile": str(OWNER_PROFILE),
    }


def enroll_audio(audio_paths: Iterable[str | Path]) -> dict:
    paths = [Path(path) for path in audio_paths]
    if len(paths) < 3:
        raise ValueError("At least three voice samples are required for enrolment")

    embeddings = [embedding_for(path) for path in paths]
    average = torch.stack(embeddings).mean(dim=0)
    average = F.normalize(average, p=2, dim=0)

    VOICE_PROFILES.mkdir(parents=True, exist_ok=True)
    torch.save(
        {
            "owner_embedding": average,
            "recordings_used": len(paths),
            "sample_rate": TARGET_SAMPLE_RATE,
        },
        str(OWNER_PROFILE),
    )
    return {
        "enrolled": True,
        "recordings_used": len(paths),
        "profile": str(OWNER_PROFILE),
    }
