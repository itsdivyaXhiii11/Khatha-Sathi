"""Chotu AI conversational engine.

Requires main.py (ChotuAI), customer_store.py (CustomerStore), and
mock_customers.json in the same folder. No real ledger writes without a
write_callback. Customer registration uses the local mock JSON store.
"""
from __future__ import annotations

from copy import deepcopy
import re
from typing import Any, Callable

from main import ChotuAI, ParsedCommand
from customer_store import CustomerStore
from paytm_mcp import build_tool_arguments, select_tool


class ChotuEngine:
    def __init__(
        self,
        language: str = "Kannada",
        write_callback: Callable | None = None,
        read_callback: Callable | None = None,
        paytm_status: Callable[[], dict] | None = None,
        paytm_tools: Callable[[], list[dict]] | None = None,
        paytm_call: Callable[[str, dict], dict] | None = None,
        paytm_auth: Callable[[], dict] | None = None,
    ):
        self.ai = ChotuAI()
        self.customer_store = CustomerStore()
        self.language = language
        self.write_callback = write_callback
        self.read_callback = read_callback
        self.paytm_status = paytm_status
        self.paytm_tools = paytm_tools
        self.paytm_call = paytm_call
        self.paytm_auth = paytm_auth
        self.pending: list[dict] | None = None
        self.paytm_pending: dict | None = None
        self.is_awake = False
        self.customer_selection = None
        self.new_customer_request = None
        self.transaction_draft = None

    def say(self, hindi: str, kannada: str, english: str) -> str:
        return {"Hindi": hindi, "Kannada": kannada, "English": english}.get(self.language, english)

    @staticmethod
    def normalize(value: Any) -> str:
        return " ".join(re.sub(r"[^\w\s]", " ", str(value or "").casefold()).split())

    def response(self, status: str, reply: str, intent: str = "clarify",
                 parsed: dict | None = None, backend_request=None,
                 customer_matches=None) -> dict:
        return {
            "status": status,
            "intent": intent,
            "reply": reply,
            "speak_text": reply,
            "parsed": parsed,
            "backend_request": backend_request,
            "pending_entries": deepcopy(self.pending),
            "pending_paytm": deepcopy(self.paytm_pending),
            "customer_matches": customer_matches or {},
            "assistant_state": "sleeping" if not self.is_awake else "listening",
        }

    def reset(self):
        self.pending = None
        self.paytm_pending = None
        self.customer_selection = None
        self.new_customer_request = None
        self.transaction_draft = None
        self.is_awake = False
        self.ai.clear_context()

    def start_demo_session(self) -> None:
        self.is_awake = True

    def _confirmation(self) -> dict:
        if not self.pending:
            return self.response("nothing_to_confirm", self.say(
                "मालिक, पुष्टि के लिए कोई लेनदेन नहीं है।",
                "ಮಾಲೀಕ, ಖಚಿತಪಡಿಸಲು ಯಾವುದೇ ವ್ಯವಹಾರ ಇಲ್ಲ.",
                "Malik, there is no transaction to confirm."), "confirm")
        if self.write_callback is None:
            return self.response("backend_required", self.say(
                "मालिक, डेटाबेस अभी जुड़ा नहीं है। लेनदेन सुरक्षित रूप से रुका है।",
                "ಮಾಲೀಕ, ಡೇಟಾಬೇಸ್ ಇನ್ನೂ ಸಂಪರ್ಕಗೊಂಡಿಲ್ಲ. ವ್ಯವಹಾರ ಬಾಕಿ ಇದೆ.",
                "Malik, the database is not connected. The transaction is still pending."), "confirm")
        try:
            result = self.write_callback(deepcopy(self.pending))
            if isinstance(result, dict) and result.get("defer_to_client") is True:
                return self.response(
                    "awaiting_local_commit",
                    str(result.get("reply") or "Please confirm the entries on screen."),
                    "confirm",
                )
            if isinstance(result, dict) and result.get("success") is True:
                self.pending = None
                return self.response("committed", str(result.get("reply") or self.say(
                    "मालिक, लेनदेन दर्ज हो गया।", "ಮಾಲೀಕ, ವ್ಯವಹಾರ ದಾಖಲಿಸಲಾಗಿದೆ.",
                    "Malik, the transaction was recorded.")), "confirm")
            return self.response("backend_rejected", str(
                result.get("reply", "Backend did not confirm the transaction.")
                if isinstance(result, dict) else "Backend did not confirm the transaction."), "confirm")
        except Exception:
            return self.response("backend_error", self.say(
                "मालिक, दोबारा कोशिश करने से पहले खाता जांचें।",
                "ಮಾಲೀಕ, ಮತ್ತೆ ಪ್ರಯತ್ನಿಸುವ ಮೊದಲು ಖಾತೆ ಪರಿಶೀಲಿಸಿ.",
                "Malik, check the ledger before retrying."), "confirm")

    def _start_registration(self, index: int, matches: dict) -> dict:
        entry = self.transaction_draft["entries"][index]
        self.new_customer_request = {
            "index": index, "stage": "relationship", "original_name": entry["customer_name"]
        }
        return self.response("new_customer_required", self.say(
            f"मालिक, {entry['customer_name']} नहीं मिला। यह परिचित ग्राहक है या नया ग्राहक?",
            f"ಮಾಲೀಕ, {entry['customer_name']} ಸಿಗಲಿಲ್ಲ. ಪರಿಚಿತ ಗ್ರಾಹಕರೇ ಅಥವಾ ಹೊಸ ಗ್ರಾಹಕರೇ?",
            f"Malik, {entry['customer_name']} is not registered. Is this a known customer or a new customer?"),
            "register_customer", customer_matches=matches)

    def _advance_draft(self) -> dict:
        """Resolve each customer in order; never prepare unidentified writes."""
        draft = self.transaction_draft
        if draft is None:
            return self.response("nothing_pending", "Malik, there is no transaction to resolve.")
        for index, entry in enumerate(draft["entries"]):
            if entry.get("customer_id"):
                continue
            name = entry["customer_name"]
            matches = self.customer_store.search(name)
            if len(matches) == 0:
                return self._start_registration(index, {name: []})
            if len(matches) > 1:
                self.customer_selection = {"index": index, "matches": deepcopy(matches)}
                choices = "; ".join(
                    f"{i + 1}. {c['name']} ({', '.join(c.get('aliases') or []) or c.get('locality') or 'no alias'})"
                    for i, c in enumerate(matches)
                )
                return self.response("customer_clarification_required",
                    f"Malik, which {name}? {choices}. Say the number, full name, or saved alias.",
                    "clarify", customer_matches={name: matches})
            entry["customer_id"] = matches[0]["id"]
            entry["customer_name"] = matches[0]["name"]

        self.pending = deepcopy(draft["entries"])
        self.transaction_draft = None
        count = len(self.pending)
        details = "; ".join(
            f"{e['customer_name']}: ₹{e['amount']:g} ({e['kind']})" for e in self.pending
        )
        return self.response("awaiting_confirmation", self.say(
            f"मालिक, {count} लेनदेन दर्ज करूँ? {details}",
            f"ಮಾಲೀಕ, {count} ವ್ಯವಹಾರಗಳನ್ನು ದಾಖಲಿಸಬೇಕೇ? {details}",
            f"Malik, should I record {count} transaction(s)? {details}"),
            draft["intent"])

    def _select_customer(self, text: str) -> dict:
        selection = self.customer_selection
        options = selection["matches"]
        answer = self.normalize(text)
        picked = []
        if answer.isdigit() and 1 <= int(answer) <= len(options):
            picked = [options[int(answer) - 1]]
        else:
            for c in options:
                names = [c["name"], *(c.get("aliases") or [])]
                if answer and any(answer == self.normalize(name) for name in names):
                    picked.append(c)
        if len(picked) != 1:
            return self.response("customer_clarification_required",
                "Malik, please choose a listed number, exact full name, or saved alias.")
        entry = self.transaction_draft["entries"][selection["index"]]
        entry["customer_id"] = picked[0]["id"]
        entry["customer_name"] = picked[0]["name"]
        self.customer_selection = None
        return self._advance_draft()

    def _register_customer(self, text: str) -> dict:
        req = self.new_customer_request
        answer = text.strip()
        normalized = self.normalize(answer)
        stage = req["stage"]
        entry = self.transaction_draft["entries"][req["index"]]
        if stage == "relationship":
            if normalized in {"known", "known customer", "i know them", "familiar", "ಪರಿಚಿತ", "परिचित", "जान पहचान", "jaanta hoon"}:
                req["name"] = req["original_name"]
                req["aliases"] = []
                req["locality"] = None
                req["stage"] = "alias"
                return self.response("customer_registration", self.say(
                    "मालिक, पहचानने के लिए एक नाम या उपनाम बताइए।",
                    "ಮಾಲೀಕ, ಗುರುತಿಸಲು ಒಂದು ಅಡ್ಡಹೆಸರು ಹೇಳಿ.",
                    "Malik, what nickname or identifying alias should I save?"), "register_customer")
            if normalized in {"unknown", "new", "new customer", "stranger", "not known", "ಹೊಸ", "ಅಪರಿಚಿತ", "नया", "नया ग्राहक", "अनजान"}:
                req["aliases"] = []
                req["stage"] = "full_name"
                return self.response("customer_registration", self.say(
                    "मालिक, ग्राहक का पूरा नाम बताइए।",
                    "ಮಾಲೀಕ, ಗ್ರಾಹಕರ ಪೂರ್ಣ ಹೆಸರು ಹೇಳಿ.",
                    "Malik, tell me the customer's full name."), "register_customer")
            return self.response("customer_registration", "Malik, say 'known customer' or 'new customer'.", "register_customer")
        if stage == "alias":
            if not answer:
                return self.response("customer_registration", "Please provide a nickname.", "register_customer")
            req["aliases"] = [answer]
            req["stage"] = "confirm"
        elif stage == "full_name":
            if len(answer.split()) < 2:
                return self.response("customer_registration", "Please give the full name (at least two words).", "register_customer")
            req["name"] = answer
            req["stage"] = "address"
            return self.response("customer_registration", self.say(
                "मालिक, पूरा पता बताइए।", "ಮಾಲೀಕ, ಸಂಪೂರ್ಣ ವಿಳಾಸ ಹೇಳಿ.",
                "Malik, please give the complete address."), "register_customer")
        elif stage == "address":
            if len(answer) < 8:
                return self.response("customer_registration", "Please give a more complete address.", "register_customer")
            req["locality"] = answer
            req["stage"] = "confirm"
        elif stage == "confirm":
            if normalized not in {"yes", "y", "haan", "ha", "confirm", "ok", "okay", "ಹೌದು", "ಹಾಂ", "हाँ", "जी हाँ"}:
                return self.response("customer_registration", "Say Yes to save this customer, or Cancel.", "register_customer")
            # Recheck name and alias before writing; refuse possible duplicates.
            possible = self.customer_store.search(req["name"])
            for alias in req.get("aliases") or []:
                possible.extend(self.customer_store.search(alias))
            if possible:
                self.new_customer_request = None
                self.transaction_draft = None
                return self.response("duplicate_customer_found",
                    "A similar customer already exists. Registration stopped; please start the transaction again and select the existing customer.", "register_customer")
            customer = self.customer_store.create_customer(
                name=req["name"], aliases=req.get("aliases", []),
                locality=req.get("locality"))
            entry["customer_id"] = customer["id"]
            entry["customer_name"] = customer["name"]
            self.new_customer_request = None
            return self._advance_draft()
        return self.response("customer_registration",
            f"Malik, save {req['name']} ({', '.join(req.get('aliases', [])) or req.get('locality') or 'no extra details'})? Say Yes or Cancel.",
            "register_customer")

    def _correct_pending(self, text: str) -> dict | None:
        """Conservative correction: only clear amount + unambiguous customer."""
        if not self.pending:
            return None
        amounts = re.findall(r"(?<!\w)(\d+(?:\.\d+)?)(?!\w)", text)
        if len(amounts) != 1:
            return None
        amount = float(amounts[0])
        if len(self.pending) == 1:
            candidates = [self.pending[0]]
        else:
            answer = self.normalize(text)
            candidates = [e for e in self.pending if self.normalize(e["customer_name"]) in answer]
        if len(candidates) != 1:
            return None
        candidates[0]["amount"] = amount
        return self.response("awaiting_confirmation", self.say(
            f"मालिक, राशि ₹{amount:g} कर दी। पुष्टि करें?",
            f"ಮಾಲೀಕ, ಮೊತ್ತ ₹{amount:g} ಗೆ ಬದಲಾಯಿಸಿದೆ. ಖಚಿತಪಡಿಸುವಿರಾ?",
            f"Malik, changed the amount to ₹{amount:g}. Confirm?"), "correct")

    # --------------------------------------------------------------- Paytm MCP
    def _paytm_available(self) -> bool:
        return callable(self.paytm_status) and callable(self.paytm_tools) and callable(self.paytm_call)

    def _safe_paytm_status(self) -> dict:
        try:
            return self.paytm_status() if callable(self.paytm_status) else {}
        except Exception:
            return {}

    def _safe_paytm_tools(self) -> list[dict]:
        try:
            tools = self.paytm_tools() if callable(self.paytm_tools) else []
            return [t for t in tools if isinstance(t, dict) and t.get("name")]
        except Exception:
            return []

    def _paytm_not_connected(self, intent: str = "paytm") -> dict:
        return self.response("paytm_login_required", self.say(
            "मालिक, Paytm अभी जुड़ा नहीं है। Settings में Chotu → Paytm पर Connect दबाइए।",
            "ಮಾಲೀಕ, Paytm ಇನ್ನೂ ಸಂಪರ್ಕಗೊಂಡಿಲ್ಲ. Settings ನಲ್ಲಿ Chotu → Paytm → Connect ಒತ್ತಿರಿ.",
            "Malik, Paytm is not connected yet. Open Settings → Chotu → Paytm and tap Connect."), intent)

    def _paytm_status_reply(self) -> dict:
        status = self._safe_paytm_status()
        if status.get("active"):
            account = status.get("account") or ""
            tools = int(status.get("tool_count") or 0)
            who = f" ({account})" if account else ""
            return self.response("paytm_active", self.say(
                f"मालिक, Paytm MCP चालू है{who}. {tools} टूल तैयार हैं।",
                f"ಮಾಲೀಕ, Paytm MCP ಸಕ್ರಿಯವಾಗಿದೆ{who}. {tools} ಟೂಲ್‌ಗಳು ಸಿದ್ಧವಾಗಿವೆ.",
                f"Malik, Paytm MCP is active{who}. {tools} tools are ready."), "paytm")
        return self._paytm_not_connected()

    def _paytm_tools_reply(self) -> dict:
        tools = self._safe_paytm_tools()
        if not tools:
            status = self._safe_paytm_status()
            if not status.get("active"):
                return self._paytm_not_connected()
            return self.response("paytm_no_tools", self.say(
                "मालिक, Paytm से कोई टूल नहीं मिला।",
                "ಮಾಲೀಕ, Paytm ನಿಂದ ಯಾವುದೇ ಟೂಲ್ ಸಿಗಲಿಲ್ಲ.",
                "Malik, Paytm did not return any tools."), "paytm")
        names = ", ".join(str(t.get("name")) for t in tools[:15])
        more = "" if len(tools) <= 15 else f" (+{len(tools) - 15})"
        return self.response("paytm_tools", self.say(
            f"मालिक, Paytm में ये टूल हैं: {names}{more}.",
            f"ಮಾಲೀಕ, Paytm ನಲ್ಲಿ ಈ ಟೂಲ್‌ಗಳಿವೆ: {names}{more}.",
            f"Malik, Paytm tools: {names}{more}."), "paytm")

    def _paytm_format_result(self, result: dict, success_status: str = "paytm_completed") -> dict:
        result = result if isinstance(result, dict) else {}
        ok = bool(result.get("ok", True)) and not result.get("isError")
        text = str(result.get("text") or "").strip()
        text = re.sub(r"\s+", " ", text)[:500]
        links = [str(link) for link in (result.get("links") or []) if link][:3]
        if not ok:
            detail = text or "Paytm did not complete the request."
            return self.response("paytm_failed", self.say(
                f"मालिक, Paytm से काम नहीं हुआ: {detail}",
                f"ಮಾಲೀಕ, Paytm ಕಾರ್ಯ ವಿಫಲವಾಯಿತು: {detail}",
                f"Malik, Paytm could not complete that: {detail}"), "paytm")
        summary = text or self.say("मालिक, काम हो गया।", "ಮಾಲೀಕ, ಕೆಲಸ ಆಯಿತು.", "Malik, done.")
        extra = (" " + " ".join(links)) if links else ""
        return self.response(success_status, (summary + extra).strip(), "paytm")

    def _paytm_run_tool(self, action: str, wanted: dict, intent: str = "paytm") -> dict:
        tools = self._safe_paytm_tools()
        if not tools:
            status = self._safe_paytm_status()
            if not status.get("active"):
                return self._paytm_not_connected(intent)
            return self.response("paytm_no_tools", self.say(
                "मालिक, Paytm से कोई टूल नहीं मिला।",
                "ಮಾಲೀಕ, Paytm ನಿಂದ ಯಾವುದೇ ಟೂಲ್ ಸಿಗಲಿಲ್ಲ.",
                "Malik, Paytm did not return any tools."), intent)
        needles = {
            "order_status": ("fetch_order_status", "order_status", "order_details"),
            "refunds": ("fetch_refund_list", "fetch_refunds", "refund_list"),
            "settlements": ("fetch_settlement_orders", "fetch_settlements", "settlement"),
            "create_payment_link": ("create_payment_link", "create_link", "payment_link"),
        }.get(action, (action,))
        tool_name = select_tool(tools, *needles)
        if not tool_name:
            return self.response("paytm_tool_missing", self.say(
                f"मालिक, Paytm में {action} टूल नहीं मिला।",
                f"ಮಾಲೀಕ, Paytm ನಲ್ಲಿ {action} ಟೂಲ್ ಸಿಗಲಿಲ್ಲ.",
                f"Malik, the Paytm {action} tool is not available."), intent)
        schema = next((t for t in tools if t.get("name") == tool_name), {})
        args = build_tool_arguments(schema, wanted)
        try:
            result = self.paytm_call(tool_name, args)
        except Exception as exc:
            return self.response("paytm_error", self.say(
                f"मालिक, Paytm से संपर्क नहीं हुआ: {str(exc)[:160]}",
                f"ಮಾಲೀಕ, Paytm ಸಂಪರ್ಕ ವಿಫಲವಾಯಿತು: {str(exc)[:160]}",
                f"Malik, Paytm could not be reached: {str(exc)[:160]}"), intent)
        return self._paytm_format_result(result)

    def _paytm_confirm(self) -> dict:
        pending = self.paytm_pending or {}
        self.paytm_pending = None
        if not pending:
            return self.response("nothing_to_confirm", self.say(
                "मालिक, Paytm के लिए कोई काम बाकी नहीं है।",
                "ಮಾಲೀಕ, Paytm ಗಾಗಿ ಯಾವುದೇ ಕೆಲಸ ಬಾಕಿ ಇಲ್ಲ.",
                "Malik, there is no pending Paytm action."), "paytm")
        try:
            result = self.paytm_call(pending["tool"], pending.get("args") or {})
        except Exception as exc:
            return self.response("paytm_error", self.say(
                f"मालिक, Paytm से संपर्क नहीं हुआ: {str(exc)[:160]}",
                f"ಮಾಲೀಕ, Paytm ಸಂಪರ್ಕ ವಿಫಲವಾಯಿತು: {str(exc)[:160]}",
                f"Malik, Paytm could not be reached: {str(exc)[:160]}"), "paytm")
        return self._paytm_format_result(result)

    def _handle_paytm(self, data: dict, text: str = "") -> dict:
        if not self._paytm_available():
            return self.response("paytm_unavailable", self.say(
                "मालिक, Paytm सेवा इस सेटअप में उपलब्ध नहीं है।",
                "ಮಾಲೀಕ, Paytm ಸೇವೆ ಈ ಸೆಟಪ್‌ನಲ್ಲಿ ಲಭ್ಯವಿಲ್ಲ.",
                "Malik, Paytm is not available in this setup."), "paytm", data)
        action = str(data.get("paytm_action") or "").strip().lower()
        if not action or action == "help":
            if action == "help" and data.get("customer_name") is None and self._extract_amount(text) and ("link" in text.lower()):
                action = "create_payment_link"
            else:
                return self.response("paytm_help", self.say(
                    "मालिक, आप कह सकते हैं: Paytm स्टेटस, पेमेंट लिंक बनाओ, ऑर्डर स्टेटस, रिफंड, या सेटलमेंट।",
                    "ಮಾಲೀಕ, ನೀವು ಹೇಳಬಹುದು: Paytm ಸ್ಥಿತಿ, ಪೇಮೆಂಟ್ ಲಿಂಕ್ ಮಾಡಿ, ಆರ್ಡರ್ ಸ್ಟೇಟಸ್, ರಿಫಂಡ್, ಅಥವಾ ಸೆಟಲ್ಮೆಂಟ್.",
                    "Malik, you can say: Paytm status, create a payment link, order status, refunds, or settlements."),
                    "paytm", data)
        if action == "status":
            return self._paytm_status_reply()
        if action == "tools":
            return self._paytm_tools_reply()
        if action == "create_payment_link":
            amount = data.get("amount") or self._extract_amount(text)
            if not amount or float(amount) <= 0:
                return self.response("needs_clarification", self.say(
                    "मालिक, पेमेंट लिंक कितने रुपये का बनाना है?",
                    "ಮಾಲೀಕ, ಪೇಮೆಂಟ್ ಲಿಂಕ್ ಎಷ್ಟು ರೂಪಾಯಿಗೆ ಬೇಕು?",
                    "Malik, for how many rupees should I create the payment link?"), "paytm", data)
            amount = float(amount)
            customer = str(data.get("customer_name") or "").strip() or self._extract_customer(text)
            purpose = f"Payment from {customer}" if customer else "Payment"
            tools = self._safe_paytm_tools()
            tool_name = select_tool(tools, "create_payment_link", "create_link", "payment_link")
            if not tools:
                status = self._safe_paytm_status()
                if not status.get("active"):
                    return self._paytm_not_connected()
                return self.response("paytm_no_tools", "Malik, Paytm did not return any tools.", "paytm", data)
            if not tool_name:
                return self.response("paytm_tool_missing", self.say(
                    "मालिक, Paytm में पेमेंट लिंक टूल नहीं मिला।",
                    "ಮಾಲೀಕ, Paytm ನಲ್ಲಿ ಪೇಮೆಂಟ್ ಲಿಂಕ್ ಟೂಲ್ ಸಿಗಲಿಲ್ಲ.",
                    "Malik, the Paytm payment-link tool is not available."), "paytm", data)
            schema = next((t for t in tools if t.get("name") == tool_name), {})
            args = build_tool_arguments(schema, {
                "amount": amount, "customer_name": customer or None, "purpose": purpose,
            })
            who = f"{customer} " if customer else ""
            self.paytm_pending = {"tool": tool_name, "args": args, "kind": "create_payment_link"}
            return self.response("paytm_awaiting_confirmation", self.say(
                f"मालिक, {who}के लिए ₹{amount:g} का Paytm पेमेंट लिंक बनाऊँ?",
                f"ಮಾಲೀಕ, {who}ಗಾಗಿ ₹{amount:g} ನ Paytm ಪೇಮೆಂಟ್ ಲಿಂಕ್ ಮಾಡಲೇ?",
                f"Malik, should I create a ₹{amount:g} Paytm payment link{' for ' + customer if customer else ''}?"),
                "paytm", data)
        if action == "order_status":
            order_id = str(data.get("order_id") or "").strip() or self._extract_order_id(text)
            if not order_id:
                return self.response("needs_clarification", self.say(
                    "मालिक, ऑर्डर आईडी बताइए।",
                    "ಮಾಲೀಕ, ಆರ್ಡರ್ ಐಡಿ ಹೇಳಿ.",
                    "Malik, tell me the order ID."), "paytm", data)
            return self._paytm_run_tool("order_status", {"order_id": order_id})
        if action in {"refunds", "settlements"}:
            return self._paytm_run_tool(action, {})
        return self._paytm_status_reply()

    @staticmethod
    def _extract_customer(text: str) -> str:
        """Pull a customer name out of 'link for Ramesh' / 'Ramesh ke liye' phrasings."""
        stop = {
            "payment", "paytm", "link", "rs", "rupees", "rupaye", "ka", "ke", "ki", "for", "of",
            "banao", "banau", "bana", "bhejo", "send", "create", "make", "pay", "link.", "please",
            "मुझे", "के", "का", "की", "लिए", "पेमेंट", "लिंक", "बनाओ",
        }
        source = str(text or "")
        patterns = [
            r"\bfor\s+([^\W\d_][\w\u0900-\u097F\u0C80-\u0CFF]*)",
            r"\b([^\W\d_][\w\u0900-\u097F\u0C80-\u0CFF]*)\s+(?:ke|ka|ki)\s+(?:liye|lie|lia)\b",
        ]
        for pattern in patterns:
            match = re.search(pattern, source, flags=re.IGNORECASE)
            if match:
                name = match.group(1).strip()
                if name.casefold() not in stop and len(name) >= 2:
                    return name
        return ""

    @staticmethod
    def _extract_amount(text: str) -> float | None:
        match = re.search(r"(?<![\w.])(\d+(?:\.\d{1,2})?)(?![\w.])", str(text or ""))
        if not match:
            return None
        try:
            value = float(match.group(1))
        except ValueError:
            return None
        return value if 0 < value <= 10_000_000 else None

    @staticmethod
    def _extract_order_id(text: str) -> str | None:
        match = re.search(r"\b([A-Za-z]{2,8}[-_]?\d{4,}[A-Za-z0-9]*)\b", str(text or ""))
        return match.group(1) if match else None

    def handle(self, text: str) -> dict:
        text = text.strip()
        norm = self.normalize(text)
        if not text:
            return self.response("empty_input", "Please say a command.")
        if norm in {"hey chotu", "hi chotu", "hello chotu"}:
            self.is_awake = True
            return self.response("activated", "Haan Malik!", "wake")
        if not self.is_awake:
            return self.response("sleeping", "Say Hey Chotu to activate me.", "sleep")
        if norm in {"go to sleep", "sleep chotu", "bye chotu"}:
            if self.pending or self.transaction_draft or self.paytm_pending:
                return self.response("pending_action_exists", "Malik, confirm or cancel the pending transaction first.")
            self.is_awake = False
            return self.response("sleeping", "Okay Malik, going to sleep.", "sleep")

        cancel_words = {"cancel", "no", "stop", "radd karo", "ರದ್ದು", "ರದ್ದುಮಾಡು", "नहीं", "रद्द करो"}
        yes_words = {"yes", "y", "haan", "ha", "confirm", "ok", "okay", "ಹೌದು", "हाँ", "जी हाँ"}
        if norm in cancel_words and (self.pending or self.transaction_draft or self.paytm_pending):
            self.pending = None
            self.transaction_draft = None
            self.paytm_pending = None
            self.customer_selection = None
            self.new_customer_request = None
            return self.response("cancelled", "Malik, the pending transaction was cancelled.", "cancel")
        if self.customer_selection is not None:
            return self._select_customer(text)
        if self.new_customer_request is not None:
            return self._register_customer(text)
        if self.paytm_pending and norm in yes_words:
            return self._paytm_confirm()
        if self.pending and norm in yes_words:
            return self._confirmation()
        if self.pending and re.search(r"\b(change|correct|instead|make it|badlo|karo)\b|ಬದಲಾಯಿಸು|बदलो", norm):
            corrected = self._correct_pending(text)
            if corrected:
                return corrected

        # Fast, deterministic Paytm status/tools/connect questions never need the LLM.
        if "paytm" in norm and not re.search(r"\d", norm):
            looks_like_status = any(w in norm for w in (
                "status", "active", "connected", "connect", "login", "linked", "chalu", "joda", "juda", "ಸಕ್ರಿಯ", "ಸಂಪರ್ಕ", "ಜೋಡ", "चालू", "जुड़", "कनेक्ट"
            ))
            if looks_like_status and "tool" not in norm and "link" not in norm and "order" not in norm and "refund" not in norm and "settlement" not in norm:
                if any(w in norm for w in ("connect", "login", "joda", "juda", "जुड़", "कनेक्ट", "ಜೋಡ", "ಸಂಪರ್ಕ")):
                    status = self._safe_paytm_status()
                    if status.get("active"):
                        return self._paytm_status_reply()
                    if not status.get("connected") and callable(self.paytm_auth):
                        try:
                            auth = self.paytm_auth()
                        except Exception:
                            auth = {}
                        url = str(auth.get("auth_url") or "")
                        if url:
                            return self.response("paytm_login_required", self.say(
                                "मालिक, Paytm जोड़ने के लिए यह लिंक खोलिए और लॉगिन कीजिए: " + url,
                                "ಮಾಲೀಕ, Paytm ಸೇರಿಸಲು ಈ ಲಿಂಕ್ ತೆರೆದು ಲಾಗಿನ್ ಮಾಡಿ: " + url,
                                "Malik, open this link and log in to connect Paytm: " + url), "paytm")
                    return self._paytm_status_reply()
                return self._paytm_status_reply()
            if "tool" in norm and any(w in norm for w in ("list", "kya", "what", "show", "dikhao", "सूची", "क्या", "ಪಟ್ಟಿ")):
                return self._paytm_tools_reply()

        parsed: ParsedCommand = self.ai.understand(text, self.language)
        data = parsed.model_dump()
        intent = parsed.intent
        if intent == "paytm":
            return self._handle_paytm(data, text)
        # The model occasionally answers "unknown" for Paytm phrasings; give the
        # deterministic Paytm handler a chance before giving up.
        if "paytm" in norm or "payment link" in norm:
            fallback = dict(data)
            lowered = text.lower()
            if "link" in lowered and self._extract_amount(text):
                fallback["paytm_action"] = "create_payment_link"
            elif "order" in lowered and self._extract_order_id(text):
                fallback["paytm_action"] = "order_status"
            elif "refund" in lowered:
                fallback["paytm_action"] = "refunds"
            elif "settlement" in lowered:
                fallback["paytm_action"] = "settlements"
            elif "tool" in lowered:
                fallback["paytm_action"] = "tools"
            else:
                fallback["paytm_action"] = "status"
            if fallback.get("paytm_action"):
                return self._handle_paytm(fallback, text)
        if intent == "confirm":
            return self._confirmation()
        if intent == "cancel":
            self.pending = None
            self.transaction_draft = None
            self.paytm_pending = None
            return self.response("cancelled", "Malik, cancelled.", intent, data)
        if intent == "correct":
            corrected = self._correct_pending(text)
            return corrected or self.response("needs_clarification",
                "Malik, please say which customer's amount to change and the new amount.", intent, data)
        if intent in {"add_credit", "record_payment"}:
            if self.pending or self.transaction_draft:
                return self.response("pending_action_exists",
                    "Malik, please confirm or cancel the previous transaction first.", intent, data)
            entries = []
            kind = "credit" if intent == "add_credit" else "payment"
            for e in data.get("entries") or []:
                if not e.get("customer_name") or e.get("amount") is None:
                    return self.response("needs_clarification", "Malik, tell me the customer name and amount.", intent, data)
                entries.append({"customer_name": e["customer_name"].strip(),
                                "amount": float(e["amount"]), "kind": kind})
            if not entries:
                return self.response("needs_clarification", "Malik, tell me the customer name and amount.", intent, data)
            self.transaction_draft = {"intent": intent, "entries": entries}
            return self._advance_draft()
        if intent in {"check_balance", "customer_history", "shop_health"}:
            request = {"action": intent,
                       "customer_name": data.get("customer_name"),
                       "date_reference": data.get("date_reference"),
                       "requested_metrics": data.get("requested_metrics", [])}
            if self.read_callback is None:
                return self.response("backend_required", self.say(
                    "मालिक, इस जानकारी के लिए डेटाबेस चाहिए।",
                    "ಮಾಲೀಕ, ಈ ಮಾಹಿತಿಗೆ ಡೇಟಾಬೇಸ್ ಬೇಕು.",
                    "Malik, I need the database to retrieve that information."),
                    intent, data, request)
            try:
                result = self.read_callback(request)
                return self.response("data_returned" if result.get("success") else "backend_rejected",
                    str(result.get("reply") or "No verified data available."), intent, data, request)
            except Exception:
                return self.response("backend_error", "Could not retrieve verified data.", intent, data, request)
        return self.response("needs_clarification" if intent == "clarify" else "unknown",
                             parsed.reply, intent, data)


if __name__ == "__main__":
    engine = ChotuEngine()
    print("Chotu AI started! Type /lang Hindi, /lang Kannada, /lang English, /reset, /quit")
    while True:
        try:
            s = input("Shopkeeper: ").strip()
        except (EOFError, KeyboardInterrupt):
            print("\nGoodbye!")
            break
        if s == "/quit":
            break
        if s == "/reset":
            engine.reset()
            print("Context cleared")
            continue
        if s.startswith("/lang "):
            lang = s[6:].strip().capitalize()
            if lang in {"Hindi", "Kannada", "English"}:
                engine.language = lang
            print("Language:", engine.language)
            continue
        if not s:
            continue
        try:
            result = engine.handle(s)
            print("Chotu:", result["speak_text"])
            print("AI Intent:", result["intent"])
            print("Status:", result["status"])
            print("Pending:", result["pending_entries"])
            if result["backend_request"] is not None:
                print("Backend request:", result["backend_request"])
        except Exception as exc:
            print("AI request failed:", type(exc).__name__, str(exc))
