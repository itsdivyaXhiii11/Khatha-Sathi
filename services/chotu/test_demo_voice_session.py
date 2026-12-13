from __future__ import annotations

import io
import tempfile
import wave
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

import demo_voice_session as demo
import engine as engine_module
import main as main_module
import test_gnani_tts as tts


def write_test_wav(path: Path) -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(16000)
        audio.writeframes(b"\x00\x00" * 1600)
    audio_data = buffer.getvalue()
    path.write_bytes(audio_data)
    return audio_data


class VoiceDemoTests(unittest.TestCase):
    def test_routes_transcript_through_engine_and_synthesizes_engine_reply(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            temp_path = Path(temp_dir)
            input_path = temp_path / "input.wav"
            write_test_wav(input_path)
            output_path = temp_path / "reply.wav"

            engine_result = {
                "speak_text": "Should I record this?",
                "status": "awaiting_confirmation",
                "intent": "add_credit",
            }
            engine_mock = Mock()
            engine_mock.return_value.handle.return_value = engine_result

            with (
                patch.object(demo, "load_dotenv"),
                patch.object(demo.os, "getenv", return_value="test-key"),
                patch.object(
                    demo,
                    "transcribe",
                    return_value={
                        "transcript": "Lia ka 200 udhaar",
                        "detected_language_code": "hi-IN",
                    },
                ),
                patch.object(demo, "ChotuEngine", engine_mock),
                patch.object(
                    demo, "synthesize", return_value=output_path
                ) as synthesize_mock,
            ):
                transcript, result, generated_path = demo.run_demo(
                    input_path,
                    output_path=output_path,
                )

            self.assertEqual(transcript, "Lia ka 200 udhaar")
            self.assertEqual(result, engine_result)
            self.assertEqual(generated_path, output_path)
            engine_mock.assert_called_once_with(
                language="Hindi",
                write_callback=None,
                read_callback=None,
            )
            engine_mock.return_value.start_demo_session.assert_called_once_with()
            engine_mock.return_value.handle.assert_called_once_with(transcript)
            synthesize_mock.assert_called_once_with(
                "Should I record this?",
                "hi-IN",
                "test-key",
                output_path,
            )

    def test_unsupported_detected_language_stops_before_groq_or_tts(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            input_path = Path(temp_dir) / "input.wav"
            write_test_wav(input_path)

            with (
                patch.object(demo, "load_dotenv"),
                patch.object(demo.os, "getenv", return_value="test-key"),
                patch.object(
                    demo,
                    "transcribe",
                    return_value={
                        "transcript": "text",
                        "detected_language_code": "mr-IN",
                    },
                ),
                patch.object(demo, "ChotuEngine") as engine_mock,
                patch.object(demo, "synthesize") as synthesize_mock,
            ):
                with self.assertRaisesRegex(RuntimeError, "not supported"):
                    demo.run_demo(input_path)

            engine_mock.assert_not_called()
            synthesize_mock.assert_not_called()

    def test_engine_stages_transaction_without_write_callback(self):
        fake_ai = Mock()
        fake_ai.understand.return_value = main_module.ParsedCommand(
            intent="add_credit",
            entries=[
                main_module.Entry(
                    customer_name="Lia",
                    amount=200,
                    kind="credit",
                )
            ],
            reply="Confirm?",
            requires_confirmation=True,
        )
        fake_store = Mock()
        fake_store.search.return_value = [
            {"id": "customer-1", "name": "Lia", "aliases": []}
        ]

        with (
            patch.object(engine_module, "ChotuAI", return_value=fake_ai),
            patch.object(engine_module, "CustomerStore", return_value=fake_store),
        ):
            command_engine = engine_module.ChotuEngine(
                language="Hindi",
                write_callback=None,
                read_callback=None,
            )

        command_engine.start_demo_session()
        response = command_engine.handle("Lia ka 200 udhaar")

        self.assertEqual(response["status"], "awaiting_confirmation")
        self.assertEqual(response["pending_entries"][0]["amount"], 200.0)
        self.assertIsNone(command_engine.write_callback)

    def test_financial_intents_force_confirmation_and_derive_kind(self):
        cases = (
            ("add_credit", "payment", "credit", "Lia ka 200 udhaar likho"),
            ("record_payment", "credit", "payment", "Lia ne 200 rupaye diye"),
        )

        for intent, supplied_kind, expected_kind, utterance in cases:
            with self.subTest(intent=intent):
                command = main_module.ParsedCommand(
                    intent=intent,
                    entries=[
                        main_module.Entry(
                            customer_name="Lia",
                            amount=200,
                            kind=supplied_kind,
                        )
                    ],
                    reply="Confirm?",
                    requires_confirmation=False,
                )
                self.assertTrue(command.requires_confirmation)
                self.assertEqual(command.entries[0].kind, expected_kind)

                fake_ai = Mock()
                fake_ai.understand.return_value = command
                fake_store = Mock()
                fake_store.search.return_value = [
                    {"id": "customer-1", "name": "Lia", "aliases": []}
                ]
                write_callback = Mock(
                    return_value={"success": True, "reply": "Saved"}
                )

                with (
                    patch.object(engine_module, "ChotuAI", return_value=fake_ai),
                    patch.object(engine_module, "CustomerStore", return_value=fake_store),
                ):
                    command_engine = engine_module.ChotuEngine(
                        language="Hindi",
                        write_callback=write_callback,
                        read_callback=None,
                    )

                command_engine.start_demo_session()
                staged = command_engine.handle(utterance)

                self.assertEqual(staged["status"], "awaiting_confirmation")
                self.assertEqual(staged["pending_entries"][0]["kind"], expected_kind)
                write_callback.assert_not_called()

                confirmed = command_engine.handle("yes")

                self.assertEqual(confirmed["status"], "committed")
                write_callback.assert_called_once_with(
                    [
                        {
                            "customer_id": "customer-1",
                            "customer_name": "Lia",
                            "amount": 200.0,
                            "kind": expected_kind,
                        }
                    ]
                )

    def test_tts_synthesizes_dynamic_text_to_validated_wav(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            output_path = Path(temp_dir) / "reply.wav"
            wav_buffer = io.BytesIO()
            with wave.open(wav_buffer, "wb") as audio:
                audio.setnchannels(1)
                audio.setsampwidth(2)
                audio.setframerate(48000)
                audio.writeframes(b"\x00\x00" * 4800)

            response = Mock(ok=True, status_code=200)
            response.headers = {"Content-Type": "audio/wav"}
            response.content = wav_buffer.getvalue()

            with patch.object(tts.requests, "post", return_value=response) as post:
                result = tts.synthesize(
                    "Should I record this?",
                    "hi-IN",
                    "test-key",
                    output_path,
                )

            self.assertEqual(result, output_path)
            self.assertEqual(output_path.read_bytes(), response.content)
            request_body = post.call_args.kwargs["json"]
            self.assertEqual(request_body["text"], "Should I record this?")
            self.assertEqual(request_body["voice"], "Chetana")
            self.assertEqual(request_body["model"], "timbre-v3.0")
            self.assertEqual(request_body["language"], "hi-IN")


if __name__ == "__main__":
    unittest.main()
