"""Offline tests for the Paytm MCP client helpers and Chotu's Paytm flow.

No network and no Groq key are needed: the OAuth/MCP transport is exercised
through pure helpers and the engine through fake callbacks.
"""

from __future__ import annotations

import os
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))

import engine as engine_module  # noqa: E402
import main as main_module  # noqa: E402
from paytm_mcp import (  # noqa: E402
    MOCK_ACCOUNT,
    MOCK_TOOLS,
    PaytmMCP,
    PaytmMCPError,
    _parse_sse,
    _tool_result,
    build_tool_arguments,
    select_tool,
)

CREATE_SCHEMA = {
    "type": "object",
    "properties": {
        "body": {
            "type": "object",
            "properties": {
                "amount": {"type": "number"},
                "customerName": {"type": "string"},
                "orderId": {"type": "string"},
                "purpose": {"type": "string"},
            },
        },
        "startDate": {"type": "string"},
        "endDate": {"type": "string"},
    },
}


class HelperTests(unittest.TestCase):
    def test_parse_sse_extracts_json_payloads(self):
        body = (
            "event: message\n"
            'data: {"jsonrpc":"2.0","id":7,"result":{"protocolVersion":"2025-06-18"}}\n'
            "\n"
            "event: message\n"
            'data: {"jsonrpc":"2.0","method":"notifications/progress"}\n'
            "\n"
        )
        payloads = _parse_sse(body)
        self.assertEqual(len(payloads), 2)
        self.assertEqual(payloads[0]["result"]["protocolVersion"], "2025-06-18")

    def test_build_tool_arguments_maps_flat_and_nested_fields(self):
        args = build_tool_arguments(
            {"name": "create_payment_link", "inputSchema": CREATE_SCHEMA},
            {"amount": 500, "customer_name": "Ramesh", "purpose": "Payment from Ramesh"},
            today=date(2026, 3, 15),
        )
        self.assertEqual(args["body"]["amount"], 500)
        self.assertEqual(args["body"]["customerName"], "Ramesh")
        self.assertEqual(args["body"]["purpose"], "Payment from Ramesh")
        self.assertEqual(args["startDate"], "2026-03-08")
        self.assertEqual(args["endDate"], "2026-03-15")
        self.assertNotIn("orderId", args["body"])

    def test_build_tool_arguments_order_status(self):
        schema = {"properties": {"orderId": {"type": "string"}}}
        self.assertEqual(build_tool_arguments({"inputSchema": schema}, {"order_id": "ORD123"}), {"orderId": "ORD123"})

    def test_select_tool_prefers_first_needle(self):
        tools = [{"name": "fetch_order_status"}, {"name": "create_payment_link"}, {"name": "create_link"}]
        self.assertEqual(select_tool(tools, "create_payment_link", "create_link"), "create_payment_link")
        self.assertEqual(select_tool(tools, "fetch_order_status", "order"), "fetch_order_status")
        self.assertIsNone(select_tool(tools, "refund"))

    def test_tool_result_extracts_text_and_links(self):
        result = _tool_result({"content": [{"type": "text", "text": "Pay here: https://paytm.example/abc done"}]})
        self.assertTrue(result["ok"])
        self.assertIn("https://paytm.example/abc", result["links"])
        failed = _tool_result({"isError": True, "content": [{"type": "text", "text": "bad request"}]})
        self.assertFalse(failed["ok"])

    def test_status_before_login_is_not_active(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            client = PaytmMCP(token_file=Path(tmp) / "paytm.json", mock=False)
            status = client.status()
            self.assertTrue(status["configured"])
            self.assertFalse(status["active"])
            self.assertTrue(status["needs_login"])
            self.assertFalse(status["registered"])


class MockPaytmTests(unittest.TestCase):
    def test_env_flag_enables_mock_without_touching_real_store(self):
        with tempfile.TemporaryDirectory() as tmp:
            token_file = Path(tmp) / "paytm.json"
            with patch.dict(os.environ, {"PAYTM_MCP_MOCK": "1"}):
                client = PaytmMCP(token_file=token_file)
            self.assertTrue(client.mock)
            status = client.status()
            self.assertTrue(status["mock"])
            self.assertTrue(status["active"])
            self.assertTrue(status["connected"])
            self.assertFalse(status["needs_login"])
            self.assertEqual(status["account"], MOCK_ACCOUNT)
            self.assertEqual(status["tool_count"], len(MOCK_TOOLS))
            self.assertEqual(status["server"], "mock://paytm-demo")
            self.assertIn("mock", status["demo_note"].lower())
            # Demo mode must never create or modify the real token store.
            self.assertFalse(token_file.exists())
            tools = client.tools()
            self.assertEqual(len(tools), len(MOCK_TOOLS))
            result = client.call_tool("create_payment_link", {"body": {"amount": 500, "customerName": "Ramesh"}})
            self.assertTrue(result["ok"])
            self.assertIn("Ramesh", result["text"])
            self.assertIn("500", result["text"])
            self.assertIn("mock", result["text"].lower())
            self.assertTrue(result["links"][0].startswith("https://paytm.example/demo/"))

    def test_mock_tools_cover_chotu_actions_and_stay_labelled(self):
        client = PaytmMCP(token_file=Path("/tmp/unused-mock-paytm.json"), mock=True)
        names = {tool["name"] for tool in client.tools()}
        for expected in (
            "create_payment_link",
            "fetch_order_status",
            "fetch_refund_list",
            "fetch_settlement_orders",
        ):
            self.assertIn(expected, names)
        order = client.call_tool("fetch_order_status", {"orderId": "ORD20260318002"})
        self.assertIn("ORD20260318002", order["text"])
        self.assertIn("mock", order["text"].lower())
        refunds = client.call_tool("fetch_refund_list", {})
        self.assertIn("refund", refunds["text"].lower())
        self.assertIn("mock", refunds["text"].lower())
        settlements = client.call_tool("fetch_settlement_orders", {})
        self.assertIn("settlement", settlements["text"].lower())
        self.assertIn("mock", settlements["text"].lower())
        with self.assertRaises(PaytmMCPError):
            client.call_tool("not_a_real_tool", {})

    def test_mock_disconnect_and_reconnect(self):
        client = PaytmMCP(token_file=Path("/tmp/unused-mock-paytm.json"), mock=True)
        self.assertEqual(client.disconnect(), {"ok": True, "mock": True})
        status = client.status()
        self.assertTrue(status["mock"])
        self.assertFalse(status["active"])
        self.assertTrue(status["needs_login"])
        self.assertEqual(status["tool_count"], 0)
        with self.assertRaises(PaytmMCPError) as caught:
            client.tools()
        self.assertTrue(caught.exception.needs_login)
        auth = client.authorize_url()
        self.assertTrue(auth["mock"])
        self.assertTrue(auth["active"])
        self.assertNotIn("auth_url", auth)
        self.assertTrue(client.status()["active"])
        self.assertEqual(len(client.tools()), len(MOCK_TOOLS))
        self.assertEqual(client.connect()["mock"], True)

    def test_mock_engine_payment_link_flow(self):
        parsed = main_module.ParsedCommand(
            intent="paytm", paytm_action="create_payment_link", amount=500, customer_name="Ramesh", reply="ok"
        )
        original_ai = engine_module.ChotuAI
        original_store = engine_module.CustomerStore

        class FakeStore:
            def search(self, _name):
                return []

        engine_module.ChotuAI = lambda: FakeAI(parsed)  # type: ignore[assignment]
        engine_module.CustomerStore = FakeStore  # type: ignore[assignment]
        try:
            with tempfile.TemporaryDirectory() as tmp:
                client = PaytmMCP(token_file=Path(tmp) / "paytm.json", mock=True)
                eng = engine_module.ChotuEngine(
                    language="English",
                    paytm_status=client.status,
                    paytm_tools=client.tools,
                    paytm_call=client.call_tool,
                )
                eng.is_awake = True
                first = eng.handle("Ramesh ke liye 500 ka payment link")
                self.assertEqual(first["status"], "paytm_awaiting_confirmation")
                second = eng.handle("yes")
                self.assertEqual(second["status"], "paytm_completed")
                self.assertIn("https://paytm.example/demo/", second["speak_text"])
                self.assertIn("mock", second["speak_text"].lower())
        finally:
            engine_module.ChotuAI = original_ai
            engine_module.CustomerStore = original_store


class FakeAI:
    def __init__(self, parsed=None):
        self.parsed = parsed
        self.history = []

    def understand(self, text, language="Hindi"):
        return self.parsed or main_module.ParsedCommand(intent="paytm", reply="ok")

    def clear_context(self):
        self.history.clear()


class EnginePaytmTests(unittest.TestCase):
    def make_engine(self, parsed=None, active=True):
        calls = []
        tools = [
            {"name": "create_payment_link", "description": "", "inputSchema": CREATE_SCHEMA},
            {"name": "fetch_order_status", "description": "", "inputSchema": {"properties": {"orderId": {"type": "string"}}}},
        ]

        def call(name, args):
            calls.append((name, args))
            return {"ok": True, "text": f"Called {name}", "links": ["https://paytm.example/link"] if name == "create_payment_link" else []}

        original_ai = engine_module.ChotuAI
        original_store = engine_module.CustomerStore

        class FakeStore:
            def search(self, _name):
                return []

        engine_module.ChotuAI = lambda: FakeAI(parsed)  # type: ignore[assignment]
        engine_module.CustomerStore = FakeStore  # type: ignore[assignment]
        try:
            eng = engine_module.ChotuEngine(
                language="English",
                paytm_status=lambda: {
                    "active": active,
                    "connected": active,
                    "needs_login": not active,
                    "tool_count": 2 if active else 0,
                    "account": "shop@paytm" if active else None,
                },
                paytm_tools=lambda: tools if active else [],
                paytm_call=call,
            )
        finally:
            engine_module.ChotuAI = original_ai
            engine_module.CustomerStore = original_store
        eng.is_awake = True
        return eng, calls

    def test_payment_link_requires_confirmation_then_calls_tool(self):
        parsed = main_module.ParsedCommand(
            intent="paytm", paytm_action="create_payment_link", amount=500, customer_name="Ramesh", reply="ok"
        )
        eng, calls = self.make_engine(parsed)
        first = eng.handle("Ramesh ke liye 500 ka payment link")
        self.assertEqual(first["status"], "paytm_awaiting_confirmation")
        self.assertTrue(first["pending_paytm"])
        self.assertEqual(calls, [])
        second = eng.handle("yes")
        self.assertEqual(second["status"], "paytm_completed")
        self.assertEqual(calls[0][0], "create_payment_link")
        self.assertEqual(calls[0][1]["body"]["amount"], 500)
        self.assertEqual(calls[0][1]["body"]["customerName"], "Ramesh")
        self.assertIn("https://paytm.example/link", second["speak_text"])

    def test_cancel_clears_paytm_pending(self):
        parsed = main_module.ParsedCommand(
            intent="paytm", paytm_action="create_payment_link", amount=200, customer_name="Priya", reply="ok"
        )
        eng, calls = self.make_engine(parsed)
        eng.handle("Priya ke liye 200 ka link")
        out = eng.handle("cancel")
        self.assertEqual(out["status"], "cancelled")
        self.assertIsNone(eng.paytm_pending)
        self.assertEqual(calls, [])

    def test_order_status_runs_without_confirmation(self):
        parsed = main_module.ParsedCommand(
            intent="paytm", paytm_action="order_status", order_id="ORD20260318002", reply="ok"
        )
        eng, calls = self.make_engine(parsed)
        out = eng.handle("Paytm order ORD20260318002 status")
        self.assertEqual(out["status"], "paytm_completed")
        self.assertEqual(calls, [("fetch_order_status", {"orderId": "ORD20260318002"})])

    def test_inactive_paytm_asks_to_connect(self):
        eng, calls = self.make_engine(active=False)
        out = eng.handle("paytm status?")
        self.assertEqual(out["status"], "paytm_login_required")
        self.assertEqual(calls, [])


if __name__ == "__main__":
    unittest.main()
