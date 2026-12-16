#!/usr/bin/env bash
# Install the optional local Chotu companion.
#
# Usage:
#   ./scripts/setup-chotu.sh
#   ./scripts/setup-chotu.sh "/path/to/chotu.ai{Old}.zip"
#
# Private data goes to .local/chotu (git-ignored). No key or voice model is tracked.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA="$ROOT/.local/chotu"
VENV="$DATA/.venv"
ZIP_PATH="${1:-}"

command -v python3 >/dev/null || { echo "python3 is required" >&2; exit 1; }
command -v ffmpeg >/dev/null || echo "warning: ffmpeg is not installed; browser recordings may not transcribe/replay."

mkdir -p "$DATA"
if [[ -n "$ZIP_PATH" ]]; then
  python3 "$ROOT/scripts/import-chotu-assets.py" "$ZIP_PATH"
fi

if [[ ! -x "$VENV/bin/python" ]]; then
  echo "Creating local Python environment at $VENV"
  python3 -m venv "$VENV"
fi

"$VENV/bin/python" -m pip install --upgrade pip
# Default: light runtime (chat + Gnani STT/TTS). Voice verification (ECAPA) is
# optional and heavy (torch/speechbrain) — opt in with CHOTU_WITH_VOICE_AUTH=1.
if [[ "${CHOTU_WITH_VOICE_AUTH:-0}" == "1" ]]; then
  "$VENV/bin/python" -m pip install -r "$ROOT/services/chotu/requirements.txt"
else
  "$VENV/bin/python" -m pip install -r "$ROOT/services/chotu/requirements-base.txt"
fi

if [[ ! -f "$DATA/.env" ]]; then
  cp "$ROOT/services/chotu/.env.example" "$DATA/.env"
  chmod 600 "$DATA/.env"
  echo "Created $DATA/.env. Add GROQ_API_KEY and GNANI_API_KEY there."
fi

echo
echo "Chotu setup complete."
echo "Start the service:  ./scripts/start-chotu.sh"
echo "Health check:       curl http://127.0.0.1:8790/health"
echo
echo "The service stays on 127.0.0.1. Do not expose it to the network."
