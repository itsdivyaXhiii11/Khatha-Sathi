"""Standalone text-to-speech test for Gnani Timbre v3.0."""

from __future__ import annotations

import io
import os
import sys
import wave
from pathlib import Path
from typing import Any

import requests
from dotenv import load_dotenv


API_URL = "https://api.vachana.ai/api/v1/tts/inference"
TEST_TEXT = "Hello! I'm Chotu, your trusted digital Khata assistant. How can I help you today?"
OUTPUT_PATH = Path(__file__).resolve().with_name("chotu_chetana_test.wav")


def _error_message(response: requests.Response) -> str:
    try:
        body: Any = response.json()
    except requests.exceptions.JSONDecodeError:
        return response.text.strip() or response.reason

    if not isinstance(body, dict):
        return response.reason

    detail = body.get("error", body.get("detail", body))
    if isinstance(detail, dict):
        message = detail.get("message", response.reason)
        code = detail.get("type", detail.get("error_code"))
        return f"{code}: {message}" if code else str(message)
    return str(detail)


def _validate_wav(audio_data: bytes) -> None:
    if not audio_data.startswith(b"RIFF") or audio_data[8:12] != b"WAVE":
        raise ValueError("The response does not contain a RIFF/WAVE file.")

    try:
        with wave.open(io.BytesIO(audio_data), "rb") as audio:
            frame_count = audio.getnframes()
            if frame_count <= 0 or audio.getframerate() <= 0:
                raise ValueError("The returned WAV contains no playable audio.")

            expected_bytes = frame_count * audio.getnchannels() * audio.getsampwidth()
            if len(audio.readframes(frame_count)) < expected_bytes:
                raise ValueError("The returned WAV audio data is incomplete.")
    except (wave.Error, EOFError) as exc:
        raise ValueError(f"The response contains an invalid WAV file: {exc}") from exc


def _play_audio(audio_path: Path) -> None:
    try:
        import winsound
    except ImportError:
        print("Automatic playback is available only on Windows; the WAV was saved.")
        return

    try:
        winsound.PlaySound(str(audio_path), winsound.SND_FILENAME)
    except (OSError, RuntimeError) as exc:
        print(f"Audio saved, but automatic playback failed: {exc}", file=sys.stderr)


def synthesize(
    text: str,
    language: str,
    api_key: str,
    output_path: Path,
) -> Path:
    if not text.strip():
        raise ValueError("Text to synthesize cannot be empty.")

    response = requests.post(
        API_URL,
        headers={"X-API-Key-ID": api_key},
        json={
            "text": text,
            "voice": "Chetana",
            "model": "timbre-v3.0",
            "language": language,
            "audio_config": {
                "sample_rate": 48000,
                "encoding": "linear_pcm",
                "container": "wav",
                "num_channels": 1,
                "sample_width": 2,
            },
        },
        timeout=60,
    )

    if not response.ok:
        raise RuntimeError(
            f"Gnani TTS request failed (HTTP {response.status_code}): "
            f"{_error_message(response)}"
        )

    content_type = response.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
    if content_type != "audio/wav":
        raise RuntimeError(
            f"Expected audio/wav but Gnani returned "
            f"{content_type or 'no Content-Type'}: {_error_message(response)}"
        )

    _validate_wav(response.content)
    output_path.write_bytes(response.content)
    return output_path


def main() -> int:
    load_dotenv(Path(__file__).resolve().with_name(".env"))
    api_key = os.getenv("GNANI_API_KEY")
    if not api_key or not api_key.strip():
        print(
            "Missing GNANI_API_KEY. Add it to the project .env file or environment.",
            file=sys.stderr,
        )
        return 1

    try:
        output_path = synthesize(TEST_TEXT, "en-IN", api_key.strip(), OUTPUT_PATH)
    except requests.exceptions.RequestException as exc:
        print(f"Could not reach Gnani: {exc}", file=sys.stderr)
        return 1
    except (OSError, RuntimeError, ValueError) as exc:
        print(f"Could not save valid generated audio: {exc}", file=sys.stderr)
        return 1

    print(f"Audio saved to: {output_path}")
    _play_audio(output_path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
