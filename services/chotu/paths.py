"""Shared path resolution for the Chotu local service.

All private data (secrets, voice profiles, recordings, mock data, venv) lives in
`<repo>/.local/chotu`, which is git-ignored. Override with CHOTU_DATA_DIR.
"""

from __future__ import annotations

import os
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = Path(os.environ.get("CHOTU_DATA_DIR") or (REPO_ROOT / ".local" / "chotu")).resolve()

ENV_FILE = DATA_DIR / ".env"
MOCK_CUSTOMERS = Path(os.environ.get("CHOTU_MOCK_CUSTOMERS") or (DATA_DIR / "mock_customers.json"))
VOICE_PROFILES = DATA_DIR / "voice_auth" / "voice_profiles"
OWNER_PROFILE = VOICE_PROFILES / "owner_profile.pt"
SPEAKER_MODEL_DIR = DATA_DIR / "pretrained_models" / "spkrec-ecapa-voxceleb"
WAKE_DIR = DATA_DIR / "wake"
WAKE_MODEL_PATH = WAKE_DIR / "hey_chotu.onnx"
# Paytm MCP OAuth client registration + tokens (private, git-ignored).
PAYTM_MCP_FILE = Path(os.environ.get("PAYTM_MCP_TOKEN_FILE") or (DATA_DIR / "paytm_mcp.json"))
