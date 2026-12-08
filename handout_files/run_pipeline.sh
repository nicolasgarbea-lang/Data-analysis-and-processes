#!/usr/bin/env bash
# Re-runs the full analysis from the included raw data (no internet needed):
# features -> demand & price models -> battery optimisation + backtest -> metrics.
# Takes roughly 15-25 minutes on a laptop. Add --data instead to re-download everything (slow, > 1 hour).
set -euo pipefail
cd "$(dirname "$0")"
[ -x .venv/bin/python ] || { echo "Run ./setup.sh first."; exit 1; }
.venv/bin/python -m src.pipeline --all --skip-download "$@"
.venv/bin/python -m src.export.export_web
echo "Done. Results are in reports/. Start the app with ./run_app.sh"
