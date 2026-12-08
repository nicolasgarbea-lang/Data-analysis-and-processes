#!/usr/bin/env bash
# Rebuild the handout/ folder: a self-contained copy of the project that runs locally
# with only Python 3.11 (prebuilt web app, models, processed AND raw data included).
#
#   ./make_handout.sh            # rebuild web/dist, then copy everything into handout/
#   ./make_handout.sh --zip      # same, plus handout.zip next to it
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(pwd)"
OUT="$ROOT/handout"

echo "1/3 Building the web app (web/dist) ..."
(cd web && { command -v bun >/dev/null && bun run build || npm run build; } >/dev/null)

echo "2/3 Copying the project into handout/ ..."
mkdir -p "$OUT"
rsync -a --delete \
  --exclude '/handout/' --exclude '/handout.zip' --exclude '/make_handout.sh' \
  --exclude '/handout_files/' \
  --exclude '.git/' --exclude '.venv/' --exclude '.pytest_cache/' \
  --exclude '__pycache__/' --exclude '*.pyc' --exclude '.DS_Store' \
  --exclude '.ipynb_checkpoints/' --exclude '/design-prototypes/' \
  --exclude '/data/live/' --exclude '/web/node_modules/' \
  --exclude '/render.yaml' --exclude '.streamlit/' \
  --exclude '/START_HERE.md' --exclude '/setup.*' --exclude '/run_*.sh' --exclude '/run_*.bat' \
  "$ROOT/" "$OUT/"

echo "3/3 Adding the start scripts and instructions ..."
cp -R "$ROOT/handout_files/." "$OUT/"
chmod +x "$OUT"/*.sh

if [[ "${1:-}" == "--zip" ]]; then
  rm -f "$ROOT/handout.zip"
  (cd "$ROOT" && zip -qr handout.zip handout)
  echo "Wrote handout.zip ($(du -h handout.zip | cut -f1))"
fi
echo "Done: handout/ ($(du -sh "$OUT" | cut -f1))"
