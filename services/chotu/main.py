
"""Chotu AI - GroqCloud AI Brain.

Works with engine.py.
Gnani STT -> Chotu AI -> Backend -> Gnani TTS.
"""

from __future__ import annotations

import json
import os
from datetime import date
from typing import Literal

from dotenv import load_dotenv
from openai import OpenAI
from pydantic import BaseModel, Field, model_validator

try:
    from paths import ENV_FILE
    load_dotenv(ENV_FILE)
except Exception:  # pragma: no cover - fallback for direct execution
    load_dotenv()

Language = Literal["Kannada", "Hindi", "English"]

Intent = Literal[
    "add_credit",
    "record_payment",
    "check_balance",
    "customer_history",
    "shop_health",
    "confirm",
    "cancel",
    "correct",
    "paytm",
    "clarify",
    "unknown",
]


class Entry(BaseModel):
    customer_name: str | None = None
    amount: float | None = Field(default=None, ge=0)
    kind: Literal["credit", "payment"] | None = None


class ParsedCommand(BaseModel):
    intent: Intent
    entries: list[Entry] = Field(default_factory=list)
    customer_name: str | None = None
    date_reference: str | None = None
    requested_metrics: list[str] = Field(default_factory=list)
    correction: str | dict | None = None
    paytm_action: str | None = None
    order_id: str | None = None
    amount: float | None = Field(default=None, ge=0)
    reply: str
    requires_confirmation: bool = False

    @model_validator(mode="after")
    def enforce_transaction_safety(self) -> ParsedCommand:
        if self.intent == "add_credit":
            self.requires_confirmation = True
            for entry in self.entries:
                entry.kind = "credit"
        elif self.intent == "record_payment":
            self.requires_confirmation = True
            for entry in self.entries:
                entry.kind = "payment"
        return self


SYSTEM = """
You are Chotu AI, an intelligent multilingual khata
assistant for Indian shopkeepers.

Your job is to UNDERSTAND shopkeeper commands and
produce structured JSON for the Python backend.

SUPPORTED LANGUAGES:
- Kannada
- Hindi
- English
- Hinglish
- Kanglish

LANGUAGE RULE:
Always reply in the preferred language.
If preferred language is Kannada, reply in Kannada script.
If preferred language is Hindi, reply in Hindi script.
If preferred language is English, reply in English.

INTENTS:

1. add_credit
Customer takes goods on credit.
Example:
"Ramesh ka 100 udhaar likho"

2. record_payment
Customer repays money.
Example:
"Ramesh ne 200 payment kiya"

3. check_balance
Shopkeeper asks about pending balance.
Example:
"Priya ka kitna udhaar baaki hai?"

4. customer_history
Shopkeeper asks about past transactions.
Example:
"Ramesh ne kal kitna payment kiya?"

5. shop_health
Shopkeeper asks about shop performance.
Example:
"Meri dukaan ki health kaisi hai?"

6. confirm
Shopkeeper confirms pending transactions.
Examples:
"Yes", "Haan", "ಹೌದು"

7. cancel
Shopkeeper cancels pending transactions.
Examples:
"Cancel", "Radd karo", "ರದ್ದುಮಾಡು"

8. correct
Shopkeeper corrects a previous transaction.
Examples:
"Nahi, Priya ka 250 karo"
"ಇಲ್ಲ, ಪ್ರಿಯಾ ಮೊತ್ತವನ್ನು 250 ರೂಪಾಯಿಗೆ ಬದಲಾಯಿಸು"

9. clarify
Command is missing required information.

10. unknown
Command is unrelated or cannot be understood.

11. paytm
Shopkeeper asks about Paytm payments, payment links, orders,
refunds or settlements. Set paytm_action to one of:
- "status": is Paytm connected / active?
- "tools": what can Paytm do?
- "create_payment_link": make a payment link. Also fill
  amount and customer_name when the shopkeeper gave them.
- "order_status": check a Paytm order. Put the order id in order_id.
- "refunds": list refunds.
- "settlements": list settlements.
- "help": how to use Paytm.
Examples:
"Paytm payment link banao Ramesh ke liye 500 ka"
  -> intent paytm, paytm_action create_payment_link, amount 500, customer_name Ramesh
"Paytm order ORD20260318002 ka status kya hai?"
  -> intent paytm, paytm_action order_status, order_id ORD20260318002
"Paytm settlement dikhao"
  -> intent paytm, paytm_action settlements
"Paytm connect hai kya?"
  -> intent paytm, paytm_action status

MULTI-CUSTOMER INTELLIGENCE:
If multiple customers appear in one command,
extract each customer separately into entries.

Example:
"Ramesh ka 100 aur Priya ka 200 udhaar likho"

intent: add_credit
entries:
- Ramesh, 100, credit
- Priya, 200, credit

CORRECTION:
When the shopkeeper changes a previous amount,
return intent "correct".
Preserve the customer name and corrected amount
in the correction field.
Do not invent customer details.

IMPORTANT:
Never claim money was saved before backend confirmation.
Never invent balances, transaction histories or shop metrics.
The backend performs all financial calculations.

For transaction commands, ask for confirmation.
Keep responses short and natural.

OUTPUT:
Return ONLY one valid JSON object.

Required JSON fields:
intent
entries
customer_name
date_reference
requested_metrics
correction
paytm_action
order_id
amount
reply
requires_confirmation

Use null for unknown optional values.
Use [] for empty arrays.
Use numbers for amounts.

Example JSON:
{
  "intent": "add_credit",
  "entries": [
    {
      "customer_name": "Ramesh",
      "amount": 100,
      "kind": "credit"
    }
  ],
  "customer_name": null,
  "date_reference": null,
  "requested_metrics": [],
  "correction": null,
  "reply": "मालिक, रमेश के 100 रुपये उधार लिख दूँ?",
  "requires_confirmation": true
}
"""


class ChotuAI:

    def __init__(self):

        key = os.getenv("GROQ_API_KEY")

        if not key:
            raise RuntimeError(
                "Add GROQ_API_KEY to your .env file"
            )

        self.client = OpenAI(
            api_key=key,
            base_url="https://api.groq.com/openai/v1",
            timeout=20.0,
            max_retries=0,
        )

        self.model = os.getenv(
            "GROQ_MODEL",
            "openai/gpt-oss-20b",
        )

        self.history: list[dict] = []

    def understand(
        self,
        utterance: str,
        language: Language = "Kannada",
    ) -> ParsedCommand:

        if language not in (
            "Kannada",
            "Hindi",
            "English",
        ):
            raise ValueError(
                "Choose Kannada, Hindi or English"
            )

        context = self.history[-4:]

        prompt = (
            f"Today: {date.today().isoformat()}\n"
            f"Preferred language: {language}\n"
            f"Recent conversation: "
            f"{json.dumps(context, ensure_ascii=False)}\n"
            f"Shopkeeper said: {utterance}\n"
            "Understand the command and return JSON."
        )

        response = self.client.chat.completions.create(
            model=self.model,
            messages=[
                {
                    "role": "system",
                    "content": SYSTEM,
                },
                {
                    "role": "user",
                    "content": prompt,
                },
            ],
            temperature=0.1,
            max_completion_tokens=1200,
            reasoning_effort="low",
            response_format={
                "type": "json_object"
            },
        )

        content = response.choices[0].message.content

        if not content:
            raise RuntimeError(
                "Groq returned an empty response"
            )

        data = json.loads(content)

        result = ParsedCommand.model_validate(data)

        self.history.append(
            {
                "user": utterance,
                "parsed": result.model_dump(),
            }
        )

        return result

    def clear_context(self):
        self.history.clear()


def demo():

    ai = ChotuAI()
    language: Language = "Kannada"

    print("Chotu AI - GroqCloud Brain Started!")
    print(
        "Commands: /lang Kannada, /lang Hindi, "
        "/lang English, /reset, /quit"
    )

    while True:

        text = input("Shopkeeper: ").strip()

        if text == "/quit":
            break

        if text == "/reset":
            ai.clear_context()
            print("Context cleared")
            continue

        if text.startswith("/lang "):
            new_language = text[6:].strip().capitalize()

            if new_language in (
                "Kannada",
                "Hindi",
                "English",
            ):
                language = new_language

            print("Language:", language)
            continue

        if not text:
            continue

        try:
            result = ai.understand(text, language)

            print("Chotu:", result.reply)
            print(
                "AI Intent:",
                result.intent,
            )
            print(
                "AI Data:",
                json.dumps(
                    result.model_dump(),
                    ensure_ascii=False,
                    indent=2,
                ),
            )

        except Exception as exc:
            print(
                "AI request failed:",
                type(exc).__name__,
                str(exc),
            )


if __name__ == "__main__":
    demo()
