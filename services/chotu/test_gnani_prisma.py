"""Standalone prerecorded-WAV test for Gnani Prisma v3.0 Speech-to-Text."""

from __future__ import annotations

import argparse
import os
import sys
import wave
from pathlib import Path

import requests
from dotenv import load_dotenv


API_URL = "https://api.vachana.ai/stt/v3"
MAX_AUDIO_SECONDS = 30


def validate_wav(audio_path: Path) -> None:
    if not audio_path.is_file():
        raise ValueError(f"Audio file does not exist: {audio_path}")
    if audio_path.suffix.lower() != ".wav":
        raise ValueError("The input file must have a .wav extension.")

    try:
        with wave.open(str(audio_path), "rb") as audio:
            frame_rate = audio.getframerate()
            frame_count = audio.getnframes()
            if frame_rate <= 0 or frame_count <= 0:
                raise ValueError("The WAV file contains no audio frames.")

            duration = frame_count / frame_rate
            if duration < 0.1:
                raise ValueError("WAV audio must be at least 0.1 seconds long.")
            if duration > MAX_AUDIO_SECONDS:
                raise ValueError("WAV audio must be 30 seconds or shorter.")
            expected_bytes = frame_count * audio.getnchannels() * audio.getsampwidth()
            if len(audio.readframes(frame_count)) < expected_bytes:
                raise ValueError("The WAV file is truncated.")
    except (wave.Error, EOFError) as exc:
        raise ValueError(f"Invalid or unsupported WAV file: {exc}") from exc


def transcribe(audio_path: Path, api_key: str) -> dict[str, object]:
    with audio_path.open("rb") as audio_file:
        response = requests.post(
            API_URL,
            headers={"X-API-Key-ID": api_key},
            files={"audio_file": (audio_path.name, audio_file, "audio/wav")},
            data={
                "model": "prisma-v3.0",
                "language_code": "indic-auto",
                "format": "codemix",
            },
            timeout=60,
        )

    try:
        body = response.json()
    except requests.exceptions.JSONDecodeError as exc:
        raise RuntimeError(
            f"Gnani returned a non-JSON response (HTTP {response.status_code})."
        ) from exc

    if not response.ok or not isinstance(body, dict) or body.get("success") is not True:
        detail = (
            body.get("error", body.get("detail", {}))
            if isinstance(body, dict)
            else {}
        )
        if isinstance(detail, dict):
            message = detail.get("message", "The API rejected the request.")
            error_type = detail.get("type", detail.get("error_code"))
            if error_type:
                message = f"{error_type}: {message}"
        else:
            message = str(detail) or "The API rejected the request."
        raise RuntimeError(f"Gnani API error (HTTP {response.status_code}): {message}")

    transcript = body.get("transcript")
    if not isinstance(transcript, str):
        raise RuntimeError("Gnani response did not contain a valid transcript.")
    return body


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Transcribe a prerecorded WAV file with Gnani Prisma v3.0."
    )
    parser.add_argument("audio_file", type=Path, help="Path to a WAV file (max 30 seconds)")
    args = parser.parse_args()

    load_dotenv(Path(__file__).resolve().with_name(".env"))
    api_key = os.getenv("GNANI_API_KEY")
    if not api_key:
        print(
            "Missing GNANI_API_KEY. Add it to the project .env file or environment.",
            file=sys.stderr,
        )
        return 1

    try:
        validate_wav(args.audio_file)
        result = transcribe(args.audio_file, api_key)
    except ValueError as exc:
        print(f"Invalid audio: {exc}", file=sys.stderr)
        return 1
    except requests.exceptions.RequestException as exc:
        print(f"Could not reach Gnani: {exc}", file=sys.stderr)
        return 1
    except OSError as exc:
        print(f"Could not read the audio file: {exc}", file=sys.stderr)
        return 1
    except RuntimeError as exc:
        print(str(exc), file=sys.stderr)
        return 1

    print("Transcript:")
    print(result["transcript"])
    detected_language = result.get("detected_language_code")
    if detected_language:
        print(f"Detected language: {detected_language}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
