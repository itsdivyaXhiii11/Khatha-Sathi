"""Paytm MCP client for the local Chotu companion.

Connects to the official Paytm MCP server (https://mcp.paytmpayments.com/mcp)
over OAuth 2.0 + Streamable HTTP, keeps the connection warm, and exposes the
merchant's payment tools to Chotu and to the app.

Secrets (OAuth client registration + tokens) live in
`.local/chotu/paytm_mcp.json`, which is git-ignored. The browser never sees
them; it only gets the authorization URL and non-secret status fields.

Nothing here moves money by itself: tools are only called after the shopkeeper
explicitly confirms the action in the app (or calls a tool from the UI).
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import secrets
import threading
import time
from datetime import date, timedelta
from typing import Any
from urllib.parse import urlencode, urlparse

import requests

from paths import PAYTM_MCP_FILE

DEFAULT_SERVER_URL = "https://mcp.paytmpayments.com/mcp"
DEFAULT_CALLBACK_URL = "http://localhost:8790/api/paytm/callback"
DEFAULT_SCOPES = "openid profile email"
MCP_PROTOCOL_VERSION = "2025-06-18"
CLIENT_NAME = "khatha-sathi-chotu"
HTTP_TIMEOUT = 20
STATE_TTL_SECONDS = 600
REFRESH_MARGIN_SECONDS = 120

# Local demo mode: explicit opt-in via PAYTM_MCP_MOCK=1. It never contacts Paytm
# and returns clearly fake, deterministic data so the app can be shown without a
# merchant account, PAN or KYC.
MOCK_ACCOUNT = "Demo Shop (mock)"
MOCK_SERVER_URL = "mock://paytm-demo"
MOCK_LINK_BASE = "https://paytm.example/demo"
MOCK_TOOLS = [
    {
        "name": "create_payment_link",
        "description": "Demo (mock): create a fake Paytm payment link. No real money moves.",
        "inputSchema": {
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
            },
        },
    },
    {
        "name": "fetch_order_status",
        "description": "Demo (mock): show a fake Paytm order status.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "orderId": {"type": "string"},
                "body": {"type": "object", "properties": {"orderId": {"type": "string"}}},
            },
        },
    },
    {
        "name": "fetch_all_orders",
        "description": "Demo (mock): list fake Paytm orders for a date range.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "startDate": {"type": "string"},
                "endDate": {"type": "string"},
            },
        },
    },
    {
        "name": "fetch_payment_links",
        "description": "Demo (mock): list fake Paytm payment links.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "startDate": {"type": "string"},
                "endDate": {"type": "string"},
                "orderId": {"type": "string"},
            },
        },
    },
    {
        "name": "fetch_refund_list",
        "description": "Demo (mock): list fake Paytm refunds.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "startDate": {"type": "string"},
                "endDate": {"type": "string"},
                "orderId": {"type": "string"},
            },
        },
    },
    {
        "name": "fetch_settlements_by_date",
        "description": "Demo (mock): show fake Paytm settlement totals for a date range.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "startDate": {"type": "string"},
                "endDate": {"type": "string"},
            },
        },
    },
    {
        "name": "fetch_settlement_orders",
        "description": "Demo (mock): list fake Paytm orders in a settlement.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "startDate": {"type": "string"},
                "endDate": {"type": "string"},
                "orderId": {"type": "string"},
            },
        },
    },
    {
        "name": "validate_vpa",
        "description": "Demo (mock): validate a fake UPI VPA.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "vpa": {"type": "string"},
            },
        },
    },
]


def _now() -> float:
    return time.time()


def _trim(value: Any, default: str = "") -> str:
    text = str(value or "").strip()
    return text or default


def _jwt_claims(token: str | None) -> dict:
    """Decode (not verify) an OAuth id_token so we can show the merchant name."""
    if not token or token.count(".") < 2:
        return {}
    try:
        payload = token.split(".")[1]
        payload += "=" * (-len(payload) % 4)
        data = json.loads(base64.urlsafe_b64decode(payload.encode("ascii")))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(64)[:96]
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).rstrip(b"=").decode("ascii")
    return verifier, challenge


def _parse_sse(text: str) -> list[dict]:
    """Parse a text/event-stream body into the JSON payloads it carries."""
    payloads: list[dict] = []
    data_lines: list[str] = []
    for raw_line in text.splitlines():
        line = raw_line.rstrip("\r")
        if not line:
            if data_lines:
                candidate = "\n".join(data_lines).strip()
                data_lines = []
                if candidate and candidate != "[DONE]":
                    try:
                        payloads.append(json.loads(candidate))
                    except json.JSONDecodeError:
                        continue
            continue
        if line.startswith(":"):
            continue
        if line.startswith("data:"):
            data_lines.append(line[5:].lstrip())
    if data_lines:
        candidate = "\n".join(data_lines).strip()
        if candidate and candidate != "[DONE]":
            try:
                payloads.append(json.loads(candidate))
            except json.JSONDecodeError:
                pass
    return payloads


class PaytmMCPError(RuntimeError):
    def __init__(self, message: str, *, code: int | None = None, needs_login: bool = False):
        super().__init__(message)
        self.code = code
        self.needs_login = needs_login


class PaytmMCP:
    def __init__(self, token_file=None, server_url: str | None = None, callback_url: str | None = None, mock: bool | None = None):
        self.token_file = token_file or PAYTM_MCP_FILE
        self.server_url = _trim(os.getenv("PAYTM_MCP_URL"), DEFAULT_SERVER_URL).rstrip("/")
        self.callback_url = _trim(os.getenv("PAYTM_MCP_CALLBACK_URL"), DEFAULT_CALLBACK_URL)
        self.scopes = _trim(os.getenv("PAYTM_MCP_SCOPES"), DEFAULT_SCOPES)
        self.auto_connect = _env_bool("PAYTM_MCP_AUTO_CONNECT", True)
        self.keepalive_seconds = max(60, _env_int("PAYTM_MCP_KEEPALIVE_SECONDS", 300))
        self.mock = _env_bool("PAYTM_MCP_MOCK", False) if mock is None else bool(mock)

        self._lock = threading.RLock()
        # Demo mode never reads or writes the real token store.
        self._store: dict[str, Any] = {} if self.mock else self._load_store()
        self._pending_states: dict[str, dict] = {}
        self._session_id: str | None = None
        self._protocol_version = MCP_PROTOCOL_VERSION
        self._tools: list[dict] = []
        self._active = False
        self._mock_active = self.mock
        self._last_ok_at: float | None = None
        self._last_error: str | None = None
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

        if not self.mock and self._store.get("access_token"):
            self._active = False  # verified by connect() / the keepalive thread

    # ---------------------------------------------------------------- storage
    def _load_store(self) -> dict:
        try:
            data = json.loads(self.token_file.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    def _save_store(self) -> None:
        try:
            self.token_file.parent.mkdir(parents=True, exist_ok=True)
            temporary = self.token_file.with_suffix(".tmp")
            temporary.write_text(json.dumps(self._store, ensure_ascii=False, indent=2), encoding="utf-8")
            try:
                os.chmod(temporary, 0o600)
            except OSError:
                pass
            temporary.replace(self.token_file)
        except Exception as exc:  # never crash the service on a disk problem
            self._last_error = f"could not save Paytm login: {type(exc).__name__}"

    def _tokens(self) -> dict:
        tokens = self._store.get("tokens")
        return tokens if isinstance(tokens, dict) else {}

    def _set_tokens(self, tokens: dict) -> None:
        self._store["tokens"] = {
            **{k: v for k, v in self._tokens().items() if k not in {"access_token", "refresh_token", "expires_in", "expires_at", "id_token", "scope", "token_type"}},
            **{k: v for k, v in tokens.items() if v is not None},
        }
        if tokens.get("expires_in") and not tokens.get("expires_at"):
            self._store["tokens"]["expires_at"] = _now() + float(tokens["expires_in"])
        self._save_store()

    def _token_valid(self) -> bool:
        tokens = self._tokens()
        if not tokens.get("access_token"):
            return False
        expires_at = float(tokens.get("expires_at") or 0)
        return not expires_at or expires_at - REFRESH_MARGIN_SECONDS > _now()

    # ------------------------------------------------------------------ OAuth
    def _discover(self) -> dict:
        cached = self._store.get("metadata")
        if isinstance(cached, dict) and cached.get("authorization_endpoint") and cached.get("token_endpoint"):
            return cached
        parsed = urlparse(self.server_url)
        origin = f"{parsed.scheme}://{parsed.netloc}"
        resource_meta = _get_json(f"{origin}/.well-known/oauth-protected-resource")
        authorization_servers = resource_meta.get("authorization_servers") if isinstance(resource_meta, dict) else None
        if isinstance(authorization_servers, list) and authorization_servers:
            issuer = str(authorization_servers[0]).rstrip("/")
        else:
            issuer = origin
        metadata = _get_json(f"{issuer}/.well-known/oauth-authorization-server")
        if not isinstance(metadata, dict) or not metadata.get("authorization_endpoint"):
            metadata = _get_json(f"{issuer}/.well-known/openid-configuration")
        if not isinstance(metadata, dict) or not metadata.get("authorization_endpoint") or not metadata.get("token_endpoint"):
            raise PaytmMCPError("Paytm OAuth metadata is unavailable")
        metadata = {
            **metadata,
            "issuer": metadata.get("issuer") or issuer,
            "resource": (resource_meta or {}).get("resource") or self.server_url,
        }
        self._store["metadata"] = metadata
        self._save_store()
        return metadata

    def _register_client(self, metadata: dict) -> dict:
        client = self._store.get("client")
        if isinstance(client, dict) and client.get("client_id"):
            return client
        endpoint = str(metadata.get("registration_endpoint") or "").strip()
        if not endpoint:
            raise PaytmMCPError("Paytm does not offer dynamic client registration")
        # Some registrars reuse client_name as client_id; a random suffix keeps
        # this installation's OAuth client separate from other local copies.
        client_name = f"{CLIENT_NAME}-{secrets.token_hex(4)}"
        response = requests.post(
            endpoint,
            json={
                "client_name": client_name,
                "redirect_uris": [self.callback_url],
                "grant_types": ["authorization_code", "refresh_token"],
                "response_types": ["code"],
                "token_endpoint_auth_method": "none",
                "scope": self.scopes,
            },
            timeout=HTTP_TIMEOUT,
            headers={"Accept": "application/json"},
        )
        data = _json_or_empty(response)
        if response.status_code >= 400 or not data.get("client_id"):
            raise PaytmMCPError(f"Paytm client registration failed ({response.status_code})")
        client = {
            "client_id": data.get("client_id"),
            "client_secret": data.get("client_secret"),
            "token_endpoint_auth_method": data.get("token_endpoint_auth_method") or "none",
        }
        self._store["client"] = client
        self._save_store()
        return client

    def authorize_url(self) -> dict:
        """Prepare the OAuth authorization URL. The merchant still logs in on Paytm."""
        with self._lock:
            if self.mock:
                self._mock_active = True
                self._last_ok_at = _now()
                self._last_error = None
                return {
                    "ok": True,
                    "mock": True,
                    "active": True,
                    "connected": True,
                    "account": MOCK_ACCOUNT,
                    "tools": len(MOCK_TOOLS),
                    "expires_in": 0,
                }
            metadata = self._discover()
            client = self._register_client(metadata)
            verifier, challenge = _pkce_pair()
            state = secrets.token_urlsafe(24)
            self._pending_states[state] = {
                "verifier": verifier,
                "created_at": _now(),
                "redirect_uri": self.callback_url,
            }
            # Drop expired pending logins so the dict cannot grow forever.
            for key, value in list(self._pending_states.items()):
                if _now() - float(value.get("created_at") or 0) > STATE_TTL_SECONDS:
                    self._pending_states.pop(key, None)
            params = {
                "response_type": "code",
                "client_id": client["client_id"],
                "redirect_uri": self.callback_url,
                "scope": self.scopes,
                "state": state,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
            }
            endpoint = metadata["authorization_endpoint"]
            separator = "&" if "?" in endpoint else "?"
            return {
                "auth_url": f"{endpoint}{separator}{urlencode(params)}",
                "state": state,
                "expires_in": STATE_TTL_SECONDS,
                "callback_url": self.callback_url,
            }

    def complete_authorization(self, code: str, state: str) -> dict:
        with self._lock:
            if self.mock:
                self._mock_active = True
                return {"ok": True, "mock": True, "account": MOCK_ACCOUNT}
            pending = self._pending_states.pop(str(state or ""), None)
            if not pending:
                raise PaytmMCPError("This Paytm login link expired. Please start again.")
            if _now() - float(pending.get("created_at") or 0) > STATE_TTL_SECONDS:
                raise PaytmMCPError("This Paytm login link expired. Please start again.")
            metadata = self._discover()
            client = self._register_client(metadata)
            form = {
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": pending.get("redirect_uri") or self.callback_url,
                "client_id": client["client_id"],
                "code_verifier": pending.get("verifier"),
            }
            if client.get("client_secret"):
                form["client_secret"] = client["client_secret"]
            tokens = self._token_request(metadata["token_endpoint"], form, client)
            self._set_tokens(tokens)
            self._last_error = None
            return {"ok": True, "account": self.account_name()}

    def _token_request(self, endpoint: str, form: dict, client: dict) -> dict:
        response = requests.post(
            endpoint,
            data={k: v for k, v in form.items() if v is not None},
            headers={"Accept": "application/json", "Content-Type": "application/x-www-form-urlencoded"},
            timeout=HTTP_TIMEOUT,
        )
        if response.status_code >= 400 and client.get("client_secret"):
            # Some OAuth servers want the secret via HTTP Basic instead of the body.
            response = requests.post(
                endpoint,
                data={k: v for k, v in form.items() if k not in {"client_secret"}},
                auth=(client["client_id"], client["client_secret"]),
                headers={"Accept": "application/json"},
                timeout=HTTP_TIMEOUT,
            )
        data = _json_or_empty(response)
        if response.status_code >= 400 or not data.get("access_token"):
            detail = str(data.get("error_description") or data.get("error") or f"HTTP {response.status_code}")[:200]
            raise PaytmMCPError(f"Paytm token exchange failed: {detail}", code=response.status_code)
        return data

    def refresh(self) -> bool:
        """Refresh the access token when possible. Returns True when a usable token remains."""
        with self._lock:
            if self.mock:
                return bool(self._mock_active)
            tokens = self._tokens()
            refresh_token = tokens.get("refresh_token")
            if not refresh_token:
                return self._token_valid()
            try:
                metadata = self._discover()
                client = self._register_client(metadata)
                form = {
                    "grant_type": "refresh_token",
                    "refresh_token": refresh_token,
                    "client_id": client["client_id"],
                }
                if client.get("client_secret"):
                    form["client_secret"] = client["client_secret"]
                fresh = self._token_request(metadata["token_endpoint"], form, client)
                if not fresh.get("refresh_token"):
                    fresh["refresh_token"] = refresh_token
                self._set_tokens(fresh)
                self._last_error = None
                return True
            except Exception as exc:
                self._last_error = str(exc)[:300]
                return False

    def disconnect(self) -> dict:
        with self._lock:
            if self.mock:
                self._mock_active = False
                self._last_ok_at = None
                self._last_error = None
                return {"ok": True, "mock": True}
            self._store.pop("tokens", None)
            self._save_store()
            self._session_id = None
            self._tools = []
            self._active = False
            self._last_ok_at = None
            self._last_error = None
            return {"ok": True}

    def account_name(self) -> str | None:
        if self.mock:
            return MOCK_ACCOUNT if self._mock_active else None
        claims = _jwt_claims(self._tokens().get("id_token"))
        return _trim(claims.get("name") or claims.get("email") or claims.get("sub")) or None

    # -------------------------------------------------------------- MCP HTTP
    def _ensure_token(self) -> str:
        tokens = self._tokens()
        if self._token_valid() and tokens.get("access_token"):
            return tokens["access_token"]
        if self.refresh():
            return self._tokens().get("access_token")
        raise PaytmMCPError(
            "Paytm login has expired. Open Settings → Chotu → Paytm and tap Connect.",
            needs_login=True,
        )

    def _rpc(self, method: str, params: dict | None = None, *, notification: bool = False) -> dict:
        token = self._ensure_token()
        payload = {"jsonrpc": "2.0", "method": method}
        if params is not None:
            payload["params"] = params
        if not notification:
            payload["id"] = secrets.randbelow(1_000_000_000) + 1
        headers = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "MCP-Protocol-Version": self._protocol_version,
        }
        if self._session_id:
            headers["Mcp-Session-Id"] = self._session_id
        response = requests.post(self.server_url, json=payload, headers=headers, timeout=HTTP_TIMEOUT)
        if response.status_code == 401:
            # Access token may have been revoked early; refresh once and retry.
            if self.refresh():
                return self._rpc(method, params, notification=notification)
            raise PaytmMCPError("Paytm rejected the login. Please connect again.", needs_login=True)
        if response.status_code == 202 or (notification and not response.content):
            return {}
        if response.status_code >= 400:
            detail = response.text[:300]
            raise PaytmMCPError(f"Paytm MCP error ({response.status_code}): {detail}", code=response.status_code)
        session_header = response.headers.get("mcp-session-id") or response.headers.get("Mcp-Session-Id")
        if session_header:
            self._session_id = session_header
        content_type = (response.headers.get("content-type") or "").lower()
        if "text/event-stream" in content_type:
            payloads = _parse_sse(response.text)
        else:
            try:
                payloads = [response.json()]
            except ValueError:
                payloads = []
        for item in payloads:
            if not isinstance(item, dict):
                continue
            if "error" in item:
                error = item.get("error") or {}
                message = error.get("message") if isinstance(error, dict) else str(error)
                raise PaytmMCPError(f"Paytm MCP error: {str(message)[:300]}")
            if "result" in item:
                return item["result"] if isinstance(item["result"], dict) else {"value": item["result"]}
        if notification:
            return {}
        raise PaytmMCPError("Paytm MCP returned an empty response")

    def _initialize_locked(self) -> None:
        result = self._rpc(
            "initialize",
            {
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": {"name": CLIENT_NAME, "version": "1.0.0"},
            },
        )
        version = _trim(result.get("protocolVersion"))
        if version:
            self._protocol_version = version
        self._rpc("notifications/initialized", {}, notification=True)

    def _fetch_tools_locked(self) -> list[dict]:
        tools: list[dict] = []
        cursor = None
        for _ in range(10):
            params = {"cursor": cursor} if cursor else {}
            result = self._rpc("tools/list", params)
            batch = result.get("tools")
            if isinstance(batch, list):
                tools.extend([t for t in batch if isinstance(t, dict) and t.get("name")])
            cursor = result.get("nextCursor")
            if not cursor:
                break
        self._tools = tools
        return tools

    def connect(self) -> dict:
        """(Re)initialize the MCP session and refresh the tool list."""
        with self._lock:
            if self.mock:
                self._mock_active = True
                self._last_ok_at = _now()
                self._last_error = None
                return {"ok": True, "mock": True, "tools": len(MOCK_TOOLS), "account": MOCK_ACCOUNT}
            if not self._tokens().get("access_token"):
                raise PaytmMCPError(
                    "Paytm is not connected yet. Open Settings → Chotu → Paytm and tap Connect.",
                    needs_login=True,
                )
            self._session_id = None
            self._initialize_locked()
            tools = self._fetch_tools_locked()
            self._active = True
            self._last_ok_at = _now()
            self._last_error = None
            self._store["last_connected_at"] = self._last_ok_at
            self._save_store()
            return {"ok": True, "tools": len(tools), "account": self.account_name()}

    def ensure_connected(self) -> dict:
        with self._lock:
            if self.mock:
                if not self._mock_active:
                    raise PaytmMCPError(
                        "Paytm demo is switched off. Open Settings → Chotu → Paytm and turn on the demo.",
                        needs_login=True,
                    )
                return {"ok": True, "mock": True}
            if self._active:
                return {"ok": True}
            return self.connect()

    def tools(self, *, force: bool = False) -> list[dict]:
        with self._lock:
            if self.mock:
                if not self._mock_active:
                    raise PaytmMCPError(
                        "Paytm demo is switched off. Open Settings → Chotu → Paytm and turn on the demo.",
                        needs_login=True,
                    )
                return [self._public_tool(t) for t in MOCK_TOOLS]
            if force or not self._tools:
                self.ensure_connected()
                self._fetch_tools_locked()
            return [self._public_tool(t) for t in self._tools]

    def call_tool(self, name: str, arguments: dict | None = None) -> dict:
        with self._lock:
            if self.mock:
                if not self._mock_active:
                    raise PaytmMCPError(
                        "Paytm demo is switched off. Open Settings → Chotu → Paytm and turn on the demo.",
                        needs_login=True,
                    )
                known = {t.get("name") for t in MOCK_TOOLS}
                if name not in known:
                    raise PaytmMCPError(f"Unknown Paytm tool: {name}")
                self._last_ok_at = _now()
                self._last_error = None
                return self._mock_call(name, arguments if isinstance(arguments, dict) else {})
            self.ensure_connected()
            if not self._tools:
                self._fetch_tools_locked()
            known = {t.get("name") for t in self._tools}
            if known and name not in known:
                raise PaytmMCPError(f"Unknown Paytm tool: {name}")
            result = self._rpc("tools/call", {"name": name, "arguments": arguments or {}})
            self._last_ok_at = _now()
            self._last_error = None
            return _tool_result(result)

    @staticmethod
    def _mock_call(name: str, arguments: dict) -> dict:
        """Deterministic fake tool output. Every response says demo/mock and uses paytm.example."""
        def pick(*keys: str) -> Any:
            body = arguments.get("body") if isinstance(arguments.get("body"), dict) else {}
            for source in (body, arguments):
                for key in keys:
                    value = source.get(key)
                    if value not in (None, ""):
                        return value
            return None

        today = date.today()
        start = str(pick("startDate", "start_date", "fromDate", "from") or (today - timedelta(days=7)).isoformat())
        end = str(pick("endDate", "end_date", "toDate", "to") or today.isoformat())
        order_id = str(pick("orderId", "order_id", "txnId", "transactionId") or f"ORD-DEMO-{today:%Y%m%d}-1001")
        customer = str(pick("customerName", "customer_name", "name") or "Demo Customer")[:80]
        raw_amount = pick("amount", "orderAmount", "txnAmount")
        try:
            amount = f"{float(raw_amount):g}" if raw_amount not in (None, "") else "500"
        except (TypeError, ValueError):
            amount = str(raw_amount)

        links: list[str] = []
        if name == "create_payment_link":
            link = f"{MOCK_LINK_BASE}/PL-DEMO-1001"
            links = [link]
            text = (
                f"Demo Paytm payment link created for {customer} — ₹{amount}. "
                f"Link: {link} (mock only, no real money)."
            )
        elif name == "fetch_order_status":
            text = f"Demo order {order_id}: PAID ₹{amount} via UPI. (mock data, no real payment)"
        elif name == "fetch_all_orders":
            text = (
                f"Demo orders ({start} to {end}): 3 orders — "
                "ORD-DEMO-1001 PAID ₹500 (Ramesh), ORD-DEMO-1002 PENDING ₹800 (Priya), "
                "ORD-DEMO-1003 PAID ₹1,000 (Demo Customer). (mock)"
            )
        elif name == "fetch_payment_links":
            links = [f"{MOCK_LINK_BASE}/PL-DEMO-1001", f"{MOCK_LINK_BASE}/PL-DEMO-1002"]
            text = (
                f"Demo payment links ({start} to {end}): PL-DEMO-1001 ₹500 for Ramesh — {links[0]}; "
                f"PL-DEMO-1002 ₹800 for Priya — {links[1]}. (mock)"
            )
        elif name == "fetch_refund_list":
            text = f"Demo refunds ({start} to {end}): 1 refund of ₹200 for order {order_id} — COMPLETED. (mock)"
        elif name == "fetch_settlements_by_date":
            text = f"Demo settlements ({start} to {end}): ₹4,500 settled across 3 transactions. (mock)"
        elif name == "fetch_settlement_orders":
            text = (
                f"Demo settlement orders ({start} to {end}): "
                "ORD-DEMO-1001 ₹500, ORD-DEMO-1003 ₹1,000 — total ₹1,500. (mock)"
            )
        elif name == "validate_vpa":
            vpa = str(pick("vpa", "vpaId", "payeeVpa") or "demo@paytm")[:80]
            text = f"Demo VPA {vpa} is valid. (mock)"
        else:
            text = f"Demo Paytm tool {name} completed. (mock)"
        return {
            "ok": True,
            "isError": False,
            "text": text[:4000],
            "links": links,
            "raw": {
                "mock": True,
                "tool": name,
                "arguments": arguments,
                "note": "Fake demo response — no real Paytm account, PAN or money.",
            },
        }

    # ---------------------------------------------------------------- status
    def status(self) -> dict:
        with self._lock:
            if self.mock:
                active = bool(self._mock_active)
                return {
                    "configured": True,
                    "mock": True,
                    "registered": True,
                    "connected": active,
                    "active": active,
                    "needs_login": not active,
                    "login_expired": False,
                    "account": MOCK_ACCOUNT if active else None,
                    "tool_count": len(MOCK_TOOLS) if active else 0,
                    "tools": [t["name"] for t in MOCK_TOOLS] if active else [],
                    "expires_at": None,
                    "last_ok_at": self._last_ok_at,
                    "last_error": self._last_error,
                    "server": MOCK_SERVER_URL,
                    "callback_url": self.callback_url,
                    "keepalive_seconds": self.keepalive_seconds,
                    "demo_note": "Fake Paytm mock data for demo only — no real account, PAN or money.",
                }
            tokens = self._tokens()
            self._store["client"] = self._store.get("client") or {}
            registered = bool((self._store.get("client") or {}).get("client_id"))
            has_token = bool(tokens.get("access_token"))
            expires_at = float(tokens.get("expires_at") or 0) or None
            if self._active and expires_at and not self._token_valid():
                # The keepalive thread will refresh; report honestly meanwhile.
                self._active = False
            return {
                "configured": True,
                "mock": False,
                "registered": registered,
                "connected": has_token,
                "active": bool(self._active and has_token),
                "needs_login": not has_token,
                "login_expired": has_token and not self._token_valid() and not tokens.get("refresh_token"),
                "account": self.account_name(),
                "tool_count": len(self._tools),
                "tools": [t.get("name") for t in self._tools],
                "expires_at": expires_at,
                "last_ok_at": self._last_ok_at,
                "last_error": self._last_error,
                "server": self.server_url,
                "callback_url": self.callback_url,
                "keepalive_seconds": self.keepalive_seconds,
            }

    @staticmethod
    def _public_tool(tool: dict) -> dict:
        return {
            "name": tool.get("name"),
            "description": _trim(tool.get("description"))[:400],
            "inputSchema": tool.get("inputSchema") if isinstance(tool.get("inputSchema"), dict) else {},
        }

    # ------------------------------------------------------------- keepalive
    def start(self) -> None:
        """Start the background connection keeper (idempotent)."""
        with self._lock:
            if self.mock:
                return
            if self._thread and self._thread.is_alive():
                return
            self._stop.clear()
            self._thread = threading.Thread(target=self._keepalive_loop, name="paytm-mcp-keepalive", daemon=True)
            self._thread.start()

    def stop(self) -> None:
        if self.mock:
            return
        self._stop.set()

    def _keepalive_loop(self) -> None:
        if self.auto_connect and self._tokens().get("access_token"):
            try:
                self.connect()
            except Exception as exc:
                self._last_error = str(exc)[:300]
        last_tools_at = _now()
        while not self._stop.wait(min(30.0, float(self.keepalive_seconds))):
            try:
                tokens = self._tokens()
                if tokens.get("access_token") and not self._token_valid():
                    self.refresh()
                if not tokens.get("access_token"):
                    continue
                now = _now()
                if not self._active:
                    self.connect()
                    last_tools_at = now
                elif now - last_tools_at >= self.keepalive_seconds:
                    # A cheap authenticated call keeps the session warm and notices
                    # revoked logins before the shopkeeper needs a tool.
                    self.tools(force=True)
                    last_tools_at = now
                    self._last_ok_at = now
            except Exception as exc:
                self._last_error = str(exc)[:300]
                self._active = False
                # If the token is gone, wait for the merchant to connect again.
                if isinstance(exc, PaytmMCPError) and exc.needs_login:
                    continue


def select_tool(tools: list[dict], *needles: str) -> str | None:
    """Pick the first tool whose name contains one of the lower-case needles."""
    for needle in needles:
        for tool in tools:
            name = str(tool.get("name") or "").lower()
            if needle in name:
                return tool.get("name")
    return None


def build_tool_arguments(tool: dict, wanted: dict, *, today: date | None = None) -> dict:
    """Map high-level values (amount, customer, dates…) onto a tool's input schema.

    The Paytm tool schemas can change; this reads ``inputSchema.properties`` at
    runtime and only fills keys it recognises. Unknown required fields are left
    for the merchant to fill in the tool drawer — we never invent money details.
    """
    schema = tool.get("inputSchema") if isinstance(tool, dict) else None
    properties = (schema or {}).get("properties") if isinstance(schema, dict) else None
    if not isinstance(properties, dict):
        return {}

    today = today or date.today()
    start = (today - timedelta(days=7)).isoformat()
    end = today.isoformat()

    def fill(props: dict, prefix: str = "") -> dict:
        args: dict = {}
        for key, spec in props.items():
            if not isinstance(spec, dict):
                continue
            lowered = key.lower()
            spec_type = str(spec.get("type") or "").lower()
            if spec_type == "object" and isinstance(spec.get("properties"), dict):
                nested = fill(spec["properties"], f"{prefix}{key}.")
                if nested:
                    args[key] = nested
                continue
            value = None
            if "amount" in lowered or lowered in {"value", "txnamount", "ordervalue"}:
                value = wanted.get("amount")
            elif "orderid" in lowered or "order_id" in lowered or lowered in {"txnid", "transactionid"}:
                value = wanted.get("order_id")
            elif "customername" in lowered or lowered in {"customer_name", "name", "customername"}:
                value = wanted.get("customer_name")
            elif "phone" in lowered or "mobile" in lowered or "contact" in lowered:
                value = wanted.get("phone")
            elif "email" in lowered:
                value = wanted.get("email")
            elif "startdate" in lowered or "fromdate" in lowered or lowered in {"start", "from", "from_date"}:
                value = wanted.get("start_date") or start
            elif "enddate" in lowered or "todate" in lowered or lowered in {"end", "to", "to_date"}:
                value = wanted.get("end_date") or end
            elif "date" in lowered:
                value = wanted.get("date") or end
            elif lowered in {"purpose", "description", "note", "notes", "remarks"}:
                value = wanted.get("purpose")
            if value not in (None, ""):
                args[key] = value
        return args

    return fill(properties)


def _tool_result(result: dict) -> dict:
    """Flatten an MCP tools/call result into text plus any links we can find."""
    text_parts: list[str] = []
    links: list[str] = []
    content = result.get("content") if isinstance(result, dict) else None
    for item in content or []:
        if not isinstance(item, dict):
            continue
        if item.get("type") == "text" and item.get("text"):
            text_parts.append(str(item["text"]))
        elif item.get("type") == "resource" and isinstance(item.get("resource"), dict):
            text = item["resource"].get("text")
            if text:
                text_parts.append(str(text))
    if isinstance(result, dict) and result.get("structuredContent"):
        text_parts.append(json.dumps(result["structuredContent"], ensure_ascii=False))
    text = "\n".join(text_parts).strip()
    for token in text.replace('"', " ").replace("'", " ").split():
        if token.startswith("https://") or token.startswith("http://"):
            links.append(token.rstrip(").,]"))
    return {
        "ok": not (isinstance(result, dict) and result.get("isError") is True),
        "isError": bool(isinstance(result, dict) and result.get("isError") is True),
        "text": text[:4000],
        "links": list(dict.fromkeys(links))[:5],
        "raw": result,
    }


def _get_json(url: str) -> dict:
    try:
        response = requests.get(url, timeout=HTTP_TIMEOUT, headers={"Accept": "application/json"})
        data = _json_or_empty(response)
        return data if response.status_code < 400 else {}
    except Exception:
        return {}


def _json_or_empty(response) -> dict:
    try:
        data = response.json()
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _env_bool(name: str, default: bool) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name) or default)
    except (TypeError, ValueError):
        return default
