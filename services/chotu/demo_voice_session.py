"""Run one prerecorded-WAV Chotu voice demo without wake-word or auth gates."""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path
from typing import Any

import requests
from dotenv import load_dotenv

from engine import ChotuEngine
from test_gnani_prisma import transcribe, validate_wav
from test_gnani_tts import _play_audio, synthesize


LANGUAGE_NAMES = {
    "en-IN": "English",
    "hi-IN": "Hindi",
    "kn-IN": "Kannada",
}
LANGUAGE_CODES = {name: code for code, name in LANGUAGE_NAMES.items()}
OUTPUT_PATH = Path(__file__).resolve().with_name("chotu_demo_reply.wav")


def run_demo(
    audio_path: Path,
    fallback_language: str = "Kannada",
    output_path: Path = OUTPUT_PATH,
) -> tuple[str, dict[str, Any], Path]:
    load_dotenv(Path(__file__).resolve().with_name(".env"))
    gnani_api_key = os.getenv("GNANI_API_KEY")
    if not gnani_api_key or not gnani_api_key.strip():
        raise RuntimeError("Missing GNANI_API_KEY in the project .env or environment.")
    if fallback_language not in LANGUAGE_CODES:
        raise ValueError("Fallback language must be Kannada, Hindi, or English.")

    validate_wav(audio_path)
    stt_result = transcribe(audio_path, gnani_api_key.strip())
    transcript = stt_result.get("transcript")
    if not isinstance(transcript, str) or not transcript.strip():
        raise RuntimeError("Prisma did not return a transcript containing speech.")

    detected_code = stt_result.get("detected_language_code")
    if detected_code is None:
        language = fallback_language
        tts_language = LANGUAGE_CODES[language]
    else:
        language = LANGUAGE_NAMES.get(detected_code)
        if language is None:
            supported = ", ".join(LANGUAGE_NAMES)
            raise RuntimeError(
                f"Detected language {detected_code!r} is not supported by "
                f"ChotuAI in this demo. Supported codes: {supported}."
            )
        tts_language = detected_code

    engine = ChotuEngine(
        language=language,
        write_callback=None,
        read_callback=None,
    )
    engine.start_demo_session()
    engine_result = engine.handle(transcript)

    speak_text = engine_result.get("speak_text")
    if not isinstance(speak_text, str) or not speak_text.strip():
        raise RuntimeError("ChotuEngine did not return text to speak.")

    audio_output = synthesize(
        speak_text,
        tts_language,
        gnani_api_key.strip(),
        output_path,
    )
    return transcript, engine_result, audio_output


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="backslashreplace")

    parser = argparse.ArgumentParser(
        description="Process one prerecorded WAV through Chotu's voice demo."
    )
    parser.add_argument("audio_file", type=Path, help="WAV file, up to 30 seconds")
    parser.add_argument(
        "--fallback-language",
        choices=tuple(LANGUAGE_CODES),
        default="Kannada",
        help="Language to use if Prisma returns no detected language code",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=OUTPUT_PATH,
        help="Path for the generated WAV reply",
    )
    args = parser.parse_args()

    try:
        transcript, result, audio_path = run_demo(
            args.audio_file,
            fallback_language=args.fallback_language,
            output_path=args.output,
        )
    except requests.exceptions.RequestException as exc:
        print(f"Voice API request failed: {exc}", file=sys.stderr)
        return 1
    except (OSError, RuntimeError, ValueError) as exc:
        print(f"Voice demo failed: {exc}", file=sys.stderr)
        return 1

    print(f"Transcript: {transcript}")
    print(f"Intent: {result.get('intent')}")
    print(f"Chotu: {result['speak_text']}")
    print(f"Status: {result.get('status')}")
    print(f"Audio saved to: {audio_path}")
    _play_audio(audio_path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
