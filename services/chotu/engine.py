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


class ChotuEngine:
    def __init__(
        self,
        language: str = "Kannada",
        write_callback: Callable | None = None,
        read_callback: Callable | None = None,
    ):
        self.ai = ChotuAI()
        self.customer_store = CustomerStore()
        self.language = language
        self.write_callback = write_callback
        self.read_callback = read_callback
        self.pending: list[dict] | None = None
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
            "customer_matches": customer_matches or {},
            "assistant_state": "sleeping" if not self.is_awake else "listening",
        }

    def reset(self):
        self.pending = None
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
            if self.pending or self.transaction_draft:
                return self.response("pending_action_exists", "Malik, confirm or cancel the pending transaction first.")
            self.is_awake = False
            return self.response("sleeping", "Okay Malik, going to sleep.", "sleep")

        cancel_words = {"cancel", "no", "stop", "radd karo", "ರದ್ದು", "ರದ್ದುಮಾಡು", "नहीं", "रद्द करो"}
        yes_words = {"yes", "y", "haan", "ha", "confirm", "ok", "okay", "ಹೌದು", "हाँ", "जी हाँ"}
        if norm in cancel_words and (self.pending or self.transaction_draft):
            self.pending = None
            self.transaction_draft = None
            self.customer_selection = None
            self.new_customer_request = None
            return self.response("cancelled", "Malik, the pending transaction was cancelled.", "cancel")
        if self.customer_selection is not None:
            return self._select_customer(text)
        if self.new_customer_request is not None:
            return self._register_customer(text)
        if self.pending and norm in yes_words:
            return self._confirmation()
        if self.pending and re.search(r"\b(change|correct|instead|make it|badlo|karo)\b|ಬದಲಾಯಿಸು|बदलो", norm):
            corrected = self._correct_pending(text)
            if corrected:
                return corrected

        parsed: ParsedCommand = self.ai.understand(text, self.language)
        data = parsed.model_dump()
        intent = parsed.intent
        if intent == "confirm":
            return self._confirmation()
        if intent == "cancel":
            self.pending = None
            self.transaction_draft = None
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
