"""Local-only HTTP bridge for Chotu AI and Khatha-Sathi.

Run from the repository root:

    .local/chotu/venv/bin/uvicorn services.chotu.server:app --host 127.0.0.1 --port 8790

The service never stores the Khatha ledger. The browser sends a compact snapshot for read
questions, and any write stays pending until the browser has committed it to the local ledger
and called `/api/ack-commit`.
"""

from __future__ import annotations

import json
import logging
import os
import subprocess
import sys
import tempfile
import threading
import uuid
from pathlib import Path
from typing import Any

# Allow both `uvicorn server:app` from this directory and `uvicorn services.chotu.server:app`
# from the repository root.
sys.path.insert(0, str(Path(__file__).resolve().parent))

import requests
from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse, Response
from pydantic import BaseModel, Field

from engine import ChotuEngine
from paytm_mcp import PaytmMCP, PaytmMCPError
from wakeword import WakeWordDetector
from paths import (
    DATA_DIR,
    ENV_FILE,
    MOCK_CUSTOMERS,
    OWNER_PROFILE,
    SPEAKER_MODEL_DIR,
    WAKE_MODEL_PATH,
)

load_dotenv(ENV_FILE)

APP_VERSION = "1.0.0"
GNANI_STT_URL = "https://api.vachana.ai/stt/v3"
GNANI_TTS_URL = "https://api.vachana.ai/api/v1/tts/inference"
MAX_AUDIO_BYTES = 20 * 1024 * 1024
MAX_MESSAGE_CHARS = 1_500

logger = logging.getLogger("chotu")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

LANGUAGE_MAP = {
    "hi": "Hindi",
    "hi-IN": "Hindi",
    "Hindi": "Hindi",
    "kn": "Kannada",
    "kn-IN": "Kannada",
    "Kannada": "Kannada",
    "en": "English",
    "en-IN": "English",
    "English": "English",
}

VOICE_LANGUAGE_MAP = {
    "hi": "hi-IN",
    "Hindi": "hi-IN",
    "kn": "kn-IN",
    "Kannada": "kn-IN",
    "en": "en-IN",
    "English": "en-IN",
}

app = FastAPI(title="Khatha-Sathi Chotu local service", version=APP_VERSION)
# Localhost by default. For a deployed frontend, set CHOTU_CORS_ORIGINS to a
# comma-separated allowlist (e.g. https://your-shop.vercel.app) — never "*":
# this service spends the owner's Groq/Gnani keys and has no auth of its own.
_extra_origins = [o.strip().rstrip("/") for o in os.getenv("CHOTU_CORS_ORIGINS", "").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_extra_origins,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$",
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)

_sessions: dict[str, dict[str, Any]] = {}
_ledger_lock = threading.Lock()
_voice_lock = threading.Lock()
_wake_detector = WakeWordDetector(WAKE_MODEL_PATH)
# Paytm MCP (official remote server over OAuth). Kept warm by a background
# thread started on app startup; tools are only called after confirmation.
paytm = PaytmMCP()


@app.on_event("startup")
def _startup_paytm() -> None:
    paytm.start()


@app.on_event("shutdown")
def _shutdown_paytm() -> None:
    paytm.stop()


class PaytmCallBody(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    arguments: dict[str, Any] = Field(default_factory=dict)


class ChatBody(BaseModel):
    session_id: str | None = None
    message: str = Field(min_length=1, max_length=MAX_MESSAGE_CHARS)
    language: str = "Hindi"
    ledger: dict[str, Any] | None = None


class AckBody(BaseModel):
    session_id: str
    reply: str | None = None


class SpeakBody(BaseModel):
    text: str = Field(min_length=1, max_length=2_000)
    language: str = "hi-IN"


def _env_bool(name: str, default: bool = False) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _language_name(value: str) -> str:
    return LANGUAGE_MAP.get(str(value or "").strip(), "Hindi")


def _voice_language(value: str) -> str:
    return VOICE_LANGUAGE_MAP.get(str(value or "").strip(), "hi-IN")


def _safe_session_id(value: str | None) -> str:
    cleaned = "".join(ch for ch in str(value or "") if ch.isalnum() or ch in "-_")[:100]
    return cleaned or str(uuid.uuid4())


def _normalise(value: Any) -> str:
    return " ".join(str(value or "").casefold().split())


def _find_customer(customers: list[dict], name: str | None) -> dict | None:
    query = _normalise(name)
    if not query:
        return None
    exact = []
    partial = []
    for customer in customers:
        candidates = [customer.get("name", ""), *(customer.get("aliases") or [])]
        normalised = [_normalise(candidate) for candidate in candidates if candidate]
        if query in normalised:
            exact.append(customer)
        elif any(query in candidate or candidate in query for candidate in normalised):
            partial.append(customer)
    pool = exact or partial
    return pool[0] if len(pool) == 1 else None


def _money(value: Any) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def _write_customer_snapshot(customers: list[dict]) -> None:
    """Mirror only the fields Chotu needs for name matching. Balances stay in the browser."""
    sanitised = []
    for customer in customers[:5_000]:
        if not isinstance(customer, dict):
            continue
        name = str(customer.get("name") or "").strip()
        if not name:
            continue
        aliases = customer.get("aliases") if isinstance(customer.get("aliases"), list) else []
        sanitised.append(
            {
                "id": str(customer.get("id") or uuid.uuid4()),
                "shop_id": "DEMO_SHOP",
                "name": name[:120],
                "aliases": [str(alias)[:80] for alias in aliases[:10]],
                "locality": str(customer.get("locality") or "")[:200] or None,
                "phone": None,
            }
        )
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    temporary = MOCK_CUSTOMERS.with_suffix(".tmp")
    temporary.write_text(json.dumps(sanitised, ensure_ascii=False, indent=2), encoding="utf-8")
    temporary.replace(MOCK_CUSTOMERS)


def _read_reply(action: str, customer: dict | None, events: list[dict], language: str) -> str:
    if action == "check_balance":
        if not customer:
            return {
                "Hindi": "मालिक, यह ग्राहक खाते में नहीं मिला।",
                "Kannada": "ಮಾಲೀಕ, ಈ ಗ್ರಾಹಕರು ಖಾತೆಯಲ್ಲಿ ಸಿಗಲಿಲ್ಲ.",
                "English": "Malik, I could not find that customer in the khata.",
            }[language]
        balance = _money(customer.get("balance"))
        if balance > 0:
            return {
                "Hindi": f"मालिक, {customer['name']} का ₹{balance:g} उधार बाकी है।",
                "Kannada": f"ಮಾಲೀಕ, {customer['name']} ಅವರ ₹{balance:g} ಉಳಿದಿದೆ.",
                "English": f"Malik, {customer['name']} owes ₹{balance:g}.",
            }[language]
        if balance < 0:
            return {
                "Hindi": f"मालिक, {customer['name']} के पास ₹{abs(balance):g} अग्रिम जमा है।",
                "Kannada": f"ಮಾಲೀಕ, {customer['name']} ಅವರ ಬಳಿ ₹{abs(balance):g} ಮುಂಗಡ ಇದೆ.",
                "English": f"Malik, {customer['name']} has an advance of ₹{abs(balance):g}.",
            }[language]
        return {
            "Hindi": f"मालिक, {customer['name']} का कोई बकाया नहीं है।",
            "Kannada": f"ಮಾಲೀಕ, {customer['name']} ಅವರ ಬಾಕಿ ಇಲ್ಲ.",
            "English": f"Malik, {customer['name']} has no pending balance.",
        }[language]

    if action == "customer_history":
        if not customer:
            return {
                "Hindi": "मालिक, यह ग्राहक खाते में नहीं मिला।",
                "Kannada": "ಮಾಲೀಕ, ಈ ಗ್ರಾಹಕರು ಖಾತೆಯಲ್ಲಿ ಸಿಗಲಿಲ್ಲ.",
                "English": "Malik, I could not find that customer in the khata.",
            }[language]
        customer_events = [
            event
            for event in events
            if str(event.get("data", {}).get("customerId") or "") == str(customer.get("id"))
            and event.get("type") in {"credit", "payment", "writeoff"}
        ][-5:]
        if not customer_events:
            return {
                "Hindi": f"मालिक, {customer['name']} का कोई हालिया लेनदेन नहीं है।",
                "Kannada": f"ಮಾಲೀಕ, {customer['name']} ಅವರ ಇತ್ತೀಚಿನ ವ್ಯವಹಾರ ಇಲ್ಲ.",
                "English": f"Malik, {customer['name']} has no recent transactions.",
            }[language]
        parts = []
        for event in customer_events:
            kind = {
                "credit": {"Hindi": "उधार", "Kannada": "ಉಧಾರ", "English": "credit"}[language],
                "payment": {"Hindi": "भुगतान", "Kannada": "ಪಾವತಿ", "English": "payment"}[language],
                "writeoff": {"Hindi": "माफ", "Kannada": "ಮನ್ನಾ", "English": "write-off"}[language],
            }[event["type"]]
            parts.append(f"{kind} ₹{_money(event.get('data', {}).get('amount')):g}")
        return {
            "Hindi": f"मालिक, {customer['name']} के हालिया लेनदेन: " + ", ".join(parts) + "।",
            "Kannada": f"ಮಾಲೀಕ, {customer['name']} ಅವರ ಇತ್ತೀಚಿನ ವ್ಯವಹಾರಗಳು: " + ", ".join(parts) + ".",
            "English": f"Malik, recent transactions for {customer['name']}: " + ", ".join(parts) + ".",
        }[language]

    return ""


def _shop_health(snapshot: dict, events: list[dict], language: str) -> str:
    customers = [c for c in snapshot.get("customers", []) if isinstance(c, dict)]
    owed = [c for c in customers if _money(c.get("balance")) > 0]
    total = sum(_money(c.get("balance")) for c in owed)
    top = max(owed, key=lambda c: _money(c.get("balance")), default=None)
    top_text = f" सबसे ज़्यादा {top['name']} का ₹{_money(top.get('balance')):g} है।" if top and language == "Hindi" else ""
    if language == "Kannada" and top:
        top_text = f" ಅತಿ ಹೆಚ್ಚು {top['name']} ಅವರ ₹{_money(top.get('balance')):g} ಬಾಕಿ ಇದೆ."
    if language == "English" and top:
        top_text = f" The largest balance is {top['name']} at ₹{_money(top.get('balance')):g}."
    return {
        "Hindi": f"मालिक, कुल ₹{total:g} उधार {len(owed)} ग्राहकों से बाकी है।{top_text}",
        "Kannada": f"ಮಾಲೀಕ, ಒಟ್ಟು ₹{total:g} ಉಧಾರ {len(owed)} ಗ್ರಾಹಕರಿಂದ ಬಾಕಿ ಇದೆ.{top_text}",
        "English": f"Malik, ₹{total:g} is pending across {len(owed)} customers.{top_text}",
    }[language]


def _perform_read(session: dict, request: dict) -> dict:
    action = str(request.get("action") or "")
    language = session.get("language", "Hindi")
    snapshot = session.get("snapshot") or {}
    events = session.get("events") or []
    if action == "shop_health":
        return {"success": True, "reply": _shop_health(snapshot, events, language)}
    customer = _find_customer(
        [c for c in snapshot.get("customers", []) if isinstance(c, dict)],
        request.get("customer_name"),
    )
    reply = _read_reply(action, customer, events, language)
    if not reply:
        return {
            "success": False,
            "reply": "Malik, I could not calculate that without a verified ledger snapshot.",
        }
    return {"success": True, "reply": reply}


def _new_session(session_id: str, language: str) -> dict:
    def write_callback(entries: list[dict]) -> dict:
        session = _sessions.get(session_id)
        if session is not None:
            session["deferred_entries"] = entries
        return {
            "defer_to_client": True,
            "reply": {
                "Hindi": "मालिक, स्क्रीन पर पुष्टि करें। खाते में लिखने से पहले मैं रुकूँगा।",
                "Kannada": "ಮಾಲೀಕ, ಸ್ಕ್ರೀನ್‌ನಲ್ಲಿ ಖಚಿತಪಡಿಸಿ. ಖಾತೆಗೆ ಬರೆಯುವ ಮೊದಲು ನಾನು ನಿಲ್ಲುತ್ತೇನೆ.",
                "English": "Malik, please confirm on screen. I will wait before writing to the khata.",
            }.get(language, "Malik, please confirm on screen."),
        }

    def read_callback(request: dict) -> dict:
        session = _sessions.get(session_id)
        if session is None:
            return {"success": False, "reply": "The local Chotu session expired. Please try again."}
        return _perform_read(session, request)

    engine = ChotuEngine(
        language=language,
        write_callback=write_callback,
        read_callback=read_callback,
        paytm_status=paytm.status,
        paytm_tools=paytm.tools,
        paytm_call=paytm.call_tool,
        paytm_auth=paytm.authorize_url,
    )
    # Opening the local Chotu screen (including a wake-phrase navigation) is an explicit
    # activation. The engine stays asleep only in its standalone demo/CLI.
    engine.start_demo_session()
    session = {
        "engine": engine,
        "language": language,
        "snapshot": {"customers": [], "totals": {}},
        "events": [],
        "deferred_entries": [],
        "last_used": 0,
    }
    _sessions[session_id] = session
    return session


def _get_session(session_id: str, language: str) -> dict:
    session = _sessions.get(session_id)
    if session is None:
        return _new_session(session_id, language)
    if session["language"] != language:
        session["language"] = language
        session["engine"].language = language
    return session


def _apply_ledger(session: dict, ledger: dict | None) -> None:
    if not isinstance(ledger, dict):
        return
    customers = ledger.get("customers") if isinstance(ledger.get("customers"), list) else []
    events = ledger.get("events") if isinstance(ledger.get("events"), list) else []
    session["snapshot"] = {
        "customers": customers[:5_000],
        "totals": ledger.get("totals") if isinstance(ledger.get("totals"), dict) else {},
    }
    session["events"] = events[-2_000:]
    _write_customer_snapshot(customers)


def _run_ffmpeg(source: Path, target: Path) -> None:
    command = [
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-i",
        str(source),
        "-ar",
        "16000",
        "-ac",
        "1",
        "-c:a",
        "pcm_s16le",
        str(target),
    ]
    try:
        subprocess.run(command, check=True, timeout=30, capture_output=True)
    except FileNotFoundError as exc:
        if source.suffix.lower() == ".wav":
            target.write_bytes(source.read_bytes())
            return
        raise RuntimeError("ffmpeg is required to convert browser recordings") from exc
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or b"").decode("utf-8", "replace")[:300]
        raise RuntimeError(f"Could not convert audio to WAV: {detail}") from exc


async def _save_upload(upload: UploadFile, directory: Path, name: str) -> Path:
    suffix = Path(upload.filename or "audio.webm").suffix.lower() or ".webm"
    source = directory / f"{name}{suffix}"
    total = 0
    with source.open("wb") as output:
        while chunk := await upload.read(256 * 1024):
            total += len(chunk)
            if total > MAX_AUDIO_BYTES:
                raise HTTPException(status_code=413, detail="Audio file is too large")
            output.write(chunk)
    if total == 0:
        raise HTTPException(status_code=400, detail="Audio file is empty")
    return source


def _gnani_key() -> str:
    key = (os.getenv("GNANI_API_KEY") or "").strip()
    if not key:
        raise HTTPException(status_code=503, detail="GNANI_API_KEY is not configured in .local/chotu/.env")
    return key


@app.get("/")
def root():
    return {"name": "Chotu local service", "version": APP_VERSION, "docs": "/docs"}


@app.get("/health")
def health():
    return {
        "ok": True,
        "version": APP_VERSION,
        "configured": {
            "groq": bool((os.getenv("GROQ_API_KEY") or "").strip()),
            "gnani": bool((os.getenv("GNANI_API_KEY") or "").strip()),
            "speaker_model": SPEAKER_MODEL_DIR.is_dir(),
            "voice_profile": OWNER_PROFILE.is_file(),
            "wake_word": _wake_detector.status()["configured"],
            "paytm_mcp": True,
            "paytm_mock": paytm.mock,
        },
        "paytm": paytm.status(),
        "privacy": "local companion only; no ledger is persisted by this service",
        "port": 8790,
    }


# ------------------------------------------------------------------- Paytm MCP
@app.get("/api/paytm/status")
def paytm_status():
    return paytm.status()


@app.post("/api/paytm/connect")
def paytm_connect():
    try:
        return paytm.authorize_url()
    except PaytmMCPError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not reach Paytm: {type(exc).__name__}") from exc


@app.get("/api/paytm/callback", response_class=HTMLResponse)
def paytm_callback(code: str | None = None, state: str | None = None, error: str | None = None, error_description: str | None = None):
    if error:
        detail = (error_description or error)[:200]
        return HTMLResponse(_callback_page(False, f"Paytm login was cancelled or refused: {detail}"), status_code=400)
    if not code or not state:
        return HTMLResponse(_callback_page(False, "Paytm did not return a login code."), status_code=400)
    try:
        paytm.complete_authorization(code, state)
        paytm.connect()
    except PaytmMCPError as exc:
        return HTMLResponse(_callback_page(False, str(exc)), status_code=400)
    except Exception as exc:
        return HTMLResponse(_callback_page(False, f"Could not finish connecting Paytm ({type(exc).__name__})."), status_code=502)
    if paytm.mock:
        message = "Paytm demo is active — this is fake data, no real account, PAN or money. You can close this tab and return to Khatha-Sathi."
    else:
        message = "Paytm is connected. Chotu is now active — you can close this tab and return to Khatha-Sathi."
    return HTMLResponse(_callback_page(True, message))


def _callback_page(ok: bool, message: str) -> str:
    safe = (message.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"))
    colour = "#1f8a4c" if ok else "#b42318"
    title = "Paytm connected" if ok else "Paytm not connected"
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>{title}</title>
<style>body{{font-family:system-ui,-apple-system,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f7f2;color:#17231a}}
.card{{max-width:420px;margin:24px;padding:28px;border-radius:18px;background:#fff;box-shadow:0 12px 34px rgba(20,50,25,.12);text-align:center}}
h1{{margin:0 0 10px;font-size:20px;color:{colour}}}p{{margin:0 0 14px;line-height:1.5}}a{{color:#1f6f3f}}</style>
</head><body><main class="card"><h1>{title}</h1><p>{safe}</p>
<p><a href="http://localhost:3000/settings">Back to Khatha-Sathi Settings</a></p></main>
<script>try{{if({str(ok).lower()}){{window.setTimeout(function(){{window.close();}},2500);}}}}catch(e){{}}</script>
</body></html>"""


@app.get("/api/paytm/tools")
def paytm_tools():
    try:
        return {"ok": True, "tools": paytm.tools()}
    except PaytmMCPError as exc:
        raise HTTPException(status_code=409 if exc.needs_login else 502, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not reach Paytm: {type(exc).__name__}") from exc


@app.post("/api/paytm/tools/call")
def paytm_call_tool(body: PaytmCallBody):
    try:
        return {"ok": True, "result": paytm.call_tool(body.name, body.arguments)}
    except PaytmMCPError as exc:
        raise HTTPException(status_code=409 if exc.needs_login else 502, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not reach Paytm: {type(exc).__name__}") from exc


@app.post("/api/paytm/disconnect")
def paytm_disconnect():
    return paytm.disconnect()


@app.post("/api/paytm/refresh")
def paytm_refresh():
    try:
        return {"ok": True, **paytm.connect()}
    except PaytmMCPError as exc:
        raise HTTPException(status_code=409 if exc.needs_login else 502, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not reach Paytm: {type(exc).__name__}") from exc


@app.post("/api/chat")
def chat(body: ChatBody):
    session_id = _safe_session_id(body.session_id)
    language = _language_name(body.language)
    message = body.message.strip()
    if not message:
        raise HTTPException(status_code=400, detail="Message is empty")
    with _ledger_lock:
        try:
            session = _get_session(session_id, language)
        except RuntimeError as exc:
            # Missing GROQ_API_KEY etc. must read as "not configured", not a 500 crash.
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        _apply_ledger(session, body.ledger)
        try:
            result = session["engine"].handle(message)
        except Exception as exc:
            # Keep implementation details out of the browser, but make local debugging possible.
            raise HTTPException(
                status_code=503,
                detail=f"Chotu's language model is unavailable: {type(exc).__name__}",
            ) from exc
        return JSONResponse({"session_id": session_id, "result": result})


@app.post("/api/ack-commit")
def ack_commit(body: AckBody):
    session_id = _safe_session_id(body.session_id)
    with _ledger_lock:
        session = _sessions.get(session_id)
        if session is None:
            raise HTTPException(status_code=404, detail="Unknown Chotu session")
        engine = session["engine"]
        engine.pending = None
        engine.transaction_draft = None
        engine.customer_selection = None
        engine.new_customer_request = None
        session["deferred_entries"] = []
        reply = body.reply or {
            "Hindi": "मालिक, लेनदेन खाते में दर्ज हो गया।",
            "Kannada": "ಮಾಲೀಕ, ವ್ಯವಹಾರ ಖಾತೆಗೆ ದಾಖಲಾಗಿದೆ.",
            "English": "Malik, the transaction is recorded in the khata.",
        }.get(session["language"], "Transaction recorded.")
        return {"ok": True, "session_id": session_id, "reply": reply}


@app.post("/api/session/reset")
def reset_session(body: AckBody):
    session_id = _safe_session_id(body.session_id)
    with _ledger_lock:
        session = _sessions.pop(session_id, None)
        if session is not None:
            session["engine"].reset()
    return {"ok": True, "session_id": session_id}


@app.post("/api/audio/transcribe")
async def transcribe(audio: UploadFile = File(...)):
    key = _gnani_key()
    with tempfile.TemporaryDirectory(prefix="chotu-stt-") as temporary:
        directory = Path(temporary)
        source = await _save_upload(audio, directory, "input")
        target = directory / "audio.wav"
        try:
            _run_ffmpeg(source, target)
            with target.open("rb") as handle:
                response = requests.post(
                    GNANI_STT_URL,
                    headers={"X-API-Key-ID": key},
                    files={"audio_file": (target.name, handle, "audio/wav")},
                    data={
                        "model": os.getenv("GNANI_STT_MODEL", "prisma-v3.0"),
                        "language_code": "indic-auto",
                        "format": "codemix",
                    },
                    timeout=60,
                )
        except requests.RequestException as exc:
            raise HTTPException(status_code=502, detail=f"Could not reach Gnani STT: {type(exc).__name__}") from exc
        try:
            payload = response.json()
        except ValueError as exc:
            raise HTTPException(status_code=502, detail="Gnani STT returned a non-JSON response") from exc
        if not response.ok or not isinstance(payload, dict) or payload.get("success") is not True:
            raise HTTPException(status_code=502, detail="Gnani STT rejected the recording")
        transcript = payload.get("transcript")
        if not isinstance(transcript, str):
            raise HTTPException(status_code=502, detail="Gnani STT returned no transcript")
        return {
            "transcript": transcript.strip(),
            "detected_language": payload.get("detected_language_code"),
        }


@app.post("/api/audio/speak")
def speak(body: SpeakBody):
    key = _gnani_key()
    text = body.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Text is empty")
    payload = {
        "text": text,
        "voice": os.getenv("GNANI_TTS_VOICE", "Chetana"),
        "model": os.getenv("GNANI_TTS_MODEL", "timbre-v3.0"),
        "language": _voice_language(body.language),
        "audio_config": {
            "sample_rate": 48000,
            "encoding": "linear_pcm",
            "container": "wav",
            "num_channels": 1,
            "sample_width": 2,
        },
    }
    try:
        response = requests.post(
            GNANI_TTS_URL,
            headers={"X-API-Key-ID": key},
            json=payload,
            timeout=60,
        )
    except requests.RequestException as exc:
        raise HTTPException(status_code=502, detail=f"Could not reach Gnani TTS: {type(exc).__name__}") from exc
    content_type = response.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
    if not response.ok or content_type != "audio/wav" or not response.content.startswith(b"RIFF"):
        raise HTTPException(status_code=502, detail="Gnani TTS did not return a WAV file")
    return Response(content=response.content, media_type="audio/wav")


@app.get("/api/wakeword/status")
def wakeword_status():
    return _wake_detector.status()


@app.post("/api/wakeword/detect")
async def wakeword_detect(request: Request):
    """Score a chunk of 16 kHz mono PCM16 audio (raw body). Audio is not stored."""
    data = await request.body()
    if len(data) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="audio chunk too large")
    return _wake_detector.detect_pcm16(data)


@app.get("/api/voice/status")
def voice_status():
    return {
        "profile": OWNER_PROFILE.is_file(),
        "model": SPEAKER_MODEL_DIR.is_dir(),
        "threshold": float(os.getenv("CHOTU_VOICE_THRESHOLD", "0.55")),
    }


@app.post("/api/voice/verify")
async def verify_voice(audio: UploadFile = File(...)):
    with _voice_lock:
        with tempfile.TemporaryDirectory(prefix="chotu-verify-") as temporary:
            directory = Path(temporary)
            source = await _save_upload(audio, directory, "voice")
            target = directory / "voice-16k.wav"
            try:
                _run_ffmpeg(source, target)
                import voice_auth_service

                threshold = float(os.getenv("CHOTU_VOICE_THRESHOLD", "0.55"))
                return voice_auth_service.verify_audio(target, threshold)
            except FileNotFoundError as exc:
                raise HTTPException(status_code=503, detail=str(exc)) from exc
            except Exception as exc:
                logger.exception("Voice verification failed")
                raise HTTPException(
                    status_code=500,
                    detail=f"Voice verification failed: {type(exc).__name__}: {exc}",
                ) from exc


@app.post("/api/voice/enroll")
async def enroll_voice(samples: list[UploadFile] = File(...)):
    if len(samples) < 3:
        raise HTTPException(status_code=400, detail="Record at least three voice samples")
    if len(samples) > 10:
        raise HTTPException(status_code=400, detail="Too many voice samples")
    with _voice_lock:
        with tempfile.TemporaryDirectory(prefix="chotu-enroll-") as temporary:
            directory = Path(temporary)
            targets = []
            for index, sample in enumerate(samples):
                source = await _save_upload(sample, directory, f"sample-{index}-input")
                target = directory / f"sample-{index}-16k.wav"
                try:
                    _run_ffmpeg(source, target)
                except RuntimeError as exc:
                    raise HTTPException(status_code=400, detail=str(exc)) from exc
                targets.append(target)
            try:
                import voice_auth_service

                return voice_auth_service.enroll_audio(targets)
            except Exception as exc:
                raise HTTPException(
                    status_code=500,
                    detail=f"Voice enrolment failed: {type(exc).__name__}",
                ) from exc


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "server:app",
        host=os.getenv("CHOTU_HOST", "127.0.0.1"),
        port=int(os.getenv("CHOTU_PORT", "8790")),
        reload=False,
    )
