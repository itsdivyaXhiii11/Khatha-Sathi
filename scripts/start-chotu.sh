#!/usr/bin/env bash
# Start the local-only Chotu companion on 127.0.0.1:8790.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENV="$ROOT/.local/chotu/.venv"
PORT="${CHOTU_PORT:-8790}"

if [[ ! -x "$VENV/bin/uvicorn" ]]; then
  echo "Chotu is not installed yet. Run: ./scripts/setup-chotu.sh" >&2
  exit 1
fi

cd "$ROOT"
exec "$VENV/bin/uvicorn" services.chotu.server:app --host "${CHOTU_HOST:-127.0.0.1}" --port "$PORT" --no-access-log
