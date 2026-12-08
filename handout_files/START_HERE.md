# Day-ahead planning for a Zurich DSO — how to run it locally

HSG *Business Analytics & Data Science Applications*, HS 2026 — group project.

This folder is the complete project: code, trained models, all data (raw downloads **and** processed tables),
results, report, and a prebuilt web app. Nothing has to be downloaded except the Python packages, and
**no Node.js / Bun is needed**.

## What you need

- **Python 3.11** (https://www.python.org/downloads/ — on Windows tick *Add python.exe to PATH*).
  If you have [uv](https://docs.astral.sh/uv/), the setup script uses it and fetches Python 3.11 by itself.
- **macOS only:** LightGBM needs OpenMP: `brew install libomp`
- About 2 GB of disk space for the Python packages.

## 1. Set up (once, ~3–5 minutes)

| macOS / Linux (Terminal, in this folder) | Windows (double-click or in `cmd`) |
|---|---|
| `./setup.sh` | `setup.bat` |

## 2. Open the web app

| macOS / Linux | Windows |
|---|---|
| `./run_app.sh` | `run_app.bat` |

Then open **http://localhost:8000** (the script tries to open it for you). Stop with `Ctrl+C`.

- **Predict tomorrow** — forecasts Zurich demand and the Swiss day-ahead price, plans the battery and shows the
  hourly auction bids. *Get today's data* downloads live data (needs internet, about 2 minutes).
- **Battery investment** — what a battery of any size would have saved, replayed month by month, plus a replay of
  any past day (works offline).
- **How it works** (top bar) — the method, models, results and limits on one page.
- The **AI assistant** in the app is optional and needs an Anthropic API key:
  set `ANTHROPIC_API_KEY` in the environment before starting the app. Everything else works without it.

## 3. (Optional) Re-run the whole analysis

| macOS / Linux | Windows |
|---|---|
| `./run_pipeline.sh` | `run_pipeline.bat` |

Rebuilds features → demand and price models (LightGBM) → battery optimisation (MILP, SciPy/HiGHS) → bids →
backtest with Swissgrid imbalance settlement → metrics, all from the included raw data, **offline**.
Takes roughly 15–25 minutes; results are written to `reports/` and the app data is refreshed.
To re-download all raw data from the public APIs instead (over an hour): `.venv/bin/python -m src.pipeline --all`.

## 4. (Optional) Run the tests

`./run_tests.sh` (macOS / Linux) or `run_tests.bat` (Windows) — the pytest suite (loaders, leakage, optimiser, bids,
backtest, app).

## Where to look

| What | Where |
|---|---|
| Project overview, all commands | `README.md` |
| Handover report (every step and decision) | `reports/Project_Handover_Report.pdf` |
| Full report / one-pager | `reports/report.md`, `day_ahead_planning.md` |
| Notebooks (EDA, models, backtest) | `notebooks/` — open with `.venv/bin/jupyter lab` (Windows: `.venv\Scripts\jupyter lab`) |
| Scroll-film presentation | `site/site_v2.html` (open in a browser) |
| Code | `src/` (data, features, models, optimisation, decision, backtest), `api/` (web service), `web/src/` (app source) |
| Results | `reports/*.csv`, `reports/figures/` |

## Alternative: Docker

If Docker is installed: `docker build -t limmat . && docker run -p 7860:7860 limmat`, then open
http://localhost:7860.

## Troubleshooting

- **`Library not loaded: libomp.dylib`** (macOS) → `brew install libomp`, then start again.
- **Port 8000 already in use** → edit the port at the end of `run_app.sh` / `run_app.bat`.
- **`python3.11` not found** → install Python 3.11, or install uv and run the setup again.
- Always run the commands **from this folder**; the modules are started with `python -m src....`.
