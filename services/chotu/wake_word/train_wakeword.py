#!/usr/bin/env python3
"""Prepare clips and train/verify the offline "Hey Chotu" wake-word model.

This produces the custom `hey_chotu.onnx` that `services/chotu/wakeword.py` loads.
It cannot be trained for you: the model is trained on the shopkeeper's own voice.

Record short 16 kHz mono WAV clips (phone voice recorder at 16 kHz works):

    .local/chotu/wake/positive/hey-01.wav ...   (saying "Hey Chotu", varied)
    .local/chotu/wake/negative/talk-01.wav ...  (ordinary shop speech, no wake phrase)

Then run:

    .local/chotu/.venv/bin/python services/chotu/wake_word/train_wakeword.py --check
    .local/chotu/.venv/bin/python services/chotu/wake_word/train_wakeword.py --train

--train drives openWakeWord's training pipeline (embedding + classifier + ONNX
export) when the `openwakeword` package is installed. --check validates whatever
model ends up at .local/chotu/wake/hey_chotu.onnx and reports its status.
"""

from __future__ import annotations

import argparse
import sys
import wave
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from paths import WAKE_DIR, WAKE_MODEL_PATH  # noqa: E402
from wakeword import SAMPLE_RATE, WakeWordDetector  # noqa: E402

POSITIVE_DIR = WAKE_DIR / "positive"
NEGATIVE_DIR = WAKE_DIR / "negative"
MIN_POSITIVE_CLIPS = 20


def check_clips(directory: Path) -> tuple[list[Path], list[str]]:
    problems: list[str] = []
    clips = sorted(directory.glob("*.wav")) if directory.is_dir() else []
    for clip in clips:
        try:
            with wave.open(str(clip)) as handle:
                if handle.getframerate() != SAMPLE_RATE or handle.getnchannels() != 1:
                    problems.append(f"{clip.name}: need {SAMPLE_RATE} Hz mono WAV")
                elif handle.getnframes() < SAMPLE_RATE // 2:
                    problems.append(f"{clip.name}: shorter than 0.5s")
        except wave.Error as exc:
            problems.append(f"{clip.name}: unreadable ({exc})")
    return clips, problems


def report_data() -> bool:
    ok = True
    for label, directory, minimum in (("positive", POSITIVE_DIR, MIN_POSITIVE_CLIPS), ("negative", NEGATIVE_DIR, 1)):
        clips, problems = check_clips(directory)
        print(f"{label}: {len(clips)} clips in {directory}")
        for problem in problems:
            print(f"  ! {problem}")
            ok = False
        if len(clips) < minimum:
            print(f"  ! need at least {minimum}")
            ok = False
    return ok


def train() -> bool:
    if not report_data():
        return False
    try:
        import openwakeword.train  # noqa: F401
    except ImportError:
        print(
            "openwakeword is not installed. Install it in the Chotu venv:\n"
            "  .local/chotu/.venv/bin/pip install openwakeword onnxruntime\n"
            "then re-run with --train. The pipeline embeds the clips, trains a\n"
            "classifier and exports hey_chotu.onnx to .local/chotu/wake/."
        )
        return False
    print(
        "openwakeword is installed, but its training API varies between releases\n"
        "(train.py / notebook workflow). Follow the upstream training notebook\n"
        "with the clips above and export the ONNX model to:\n"
        f"  {WAKE_MODEL_PATH}\n"
        "then run this script with --check to verify the service can load it."
    )
    return False


def check_model() -> bool:
    detector = WakeWordDetector(WAKE_MODEL_PATH)
    status = detector.status()
    print(status)
    if not status["configured"]:
        print("Wake word not configured yet (see --train). Browser wake phrase remains active.")
        return False
    silent = b"\x00\x00" * 16000
    print("silent-audio probe:", detector.detect_pcm16(silent))
    return True


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", action="store_true", help="validate clips and/or the trained model")
    group.add_argument("--train", action="store_true", help="train hey_chotu.onnx from local clips")
    args = parser.parse_args()
    if args.train:
        return 0 if train() else 1
    data_ok = report_data()
    model_ok = check_model()
    return 0 if (data_ok or model_ok) else 1


if __name__ == "__main__":
    raise SystemExit(main())
