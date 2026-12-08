#!/usr/bin/env bash
# One-time setup (macOS / Linux): creates .venv with Python 3.11 and installs the pinned packages.
set -euo pipefail
cd "$(dirname "$0")"

if [[ "$(uname)" == "Darwin" ]] && ! { [ -e /opt/homebrew/opt/libomp ] || [ -e /usr/local/opt/libomp ]; }; then
  echo "NOTE: LightGBM needs OpenMP on macOS. If the install or import fails, run:  brew install libomp"
fi

if command -v uv >/dev/null 2>&1; then
  echo "Using uv ..."
  uv venv --python 3.11 .venv
  uv pip install --python .venv -r requirements.txt
else
  PY="$(command -v python3.11 || true)"
  if [[ -z "$PY" ]]; then
    echo "Python 3.11 not found. Install it (https://www.python.org/downloads/) or install uv (https://docs.astral.sh/uv/) and run this again."
    exit 1
  fi
  "$PY" -m venv .venv
  .venv/bin/python -m pip install --upgrade pip
  .venv/bin/python -m pip install -r requirements.txt
fi

.venv/bin/python -c "import lightgbm, scipy, fastapi; print('Setup OK - now run ./run_app.sh')"
