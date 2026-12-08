#!/usr/bin/env bash
# Starts the web app + planning service on http://localhost:8000
set -euo pipefail
cd "$(dirname "$0")"
[ -x .venv/bin/python ] || { echo "Run ./setup.sh first."; exit 1; }
echo "Open http://localhost:8000 in your browser (Ctrl+C to stop)."
( sleep 4; if command -v open >/dev/null; then open http://localhost:8000; elif command -v xdg-open >/dev/null; then xdg-open http://localhost:8000; fi ) >/dev/null 2>&1 &
exec .venv/bin/python -m uvicorn api.server:app --host 127.0.0.1 --port 8000
