# Day-ahead planning for a Zurich DSO

University group project (HSG, *Business Analytics & Data Science Applications*, HS 2026).

**New to the project? Start with the handover report:** [`reports/Project_Handover_Report.pdf`](reports/Project_Handover_Report.pdf)
(every step, every decision and why, and how to run and change it). Short version: [`PITCH.md`](PITCH.md).

**Limmat Energie AG** is a fictional distribution system operator (DSO) that supplies the city of Zurich (its demand
is the real ewz grid load of the city) and owns a fictional 20 MW / 40 MWh grid battery. Every day at 10:00, one hour
before the Swiss day-ahead auction closes, the project

1. forecasts Zurich demand and the Swiss day-ahead price for the six 4-hour blocks of tomorrow,
2. plans the battery with a small mixed-integer optimisation model,
3. turns the plan into hourly auction bids, and
4. in the backtest, settles the bids with the actual prices and demand (imbalance included), in CHF.

Test month October 2026: demand MAE 3.34 MW, price MAE 10.99 EUR/MWh. Under **real Swissgrid quarter-hour settlement**
(BG-AEP single price, `reports/backtest_imbalance_real_monthly.csv`), the system saves **CHF 171,348** in October 2026
(CHF 125,845 from the better demand forecast, CHF 45,503 from the battery; 7-day block bootstrap 95 % interval
CHF 52,988 to 325,371). Across all 10 months of 2026 (Jan to Oct, real single price) it saves **CHF 2,990,779**
(95 % interval CHF 1,381,694 to 5,584,345); across all 13 months including Oct to Dec 2025 under Swissgrid's 2025
two-price system it saves **CHF 4,213,824** (95 % interval CHF 2,436,378 to 6,560,755). Under the fixed ±20 %
sensitivity rule, October is CHF 226,499 (CHF 181,033 demand + CHF 45,466 battery).

> **Caveat next to the headline.** Real Swissgrid 15-minute prices are now used for all 13 months (2025 two-price
> `BG-short` / `BG-long` for Oct to Dec 2025, 2026 single-price `BG-AEP` for Jan to Oct 2026; fixed ±10 % to ±60 %
> stay as a sensitivity). What remains assumed: the 20 MW / 40 MWh battery is fictional, bids are placed hourly rather
> than per quarter-hour (causing an unavoidable within-hour ramp cost for every hourly bidder), and no intraday
> trading is modelled. October 2026 is still the only clean out-of-sample test month for the tuned decision rules.

**Research question:** how much can a DSO save by combining a demand forecast and a price forecast with a
storage-constrained bidding optimisation, compared with naive planning? Known weak points in plain words: one-pager
(`day_ahead_planning.md`, after section 6) and report §8.

- One-pager: [`day_ahead_planning.md`](day_ahead_planning.md)
- Full report: [`reports/report.md`](reports/report.md) · slide outline: [`reports/slide_outline.md`](reports/slide_outline.md)

## Folder layout

```
README.md                  this file
day_ahead_planning.md      one-pager
config.yaml                forecast time, periods, battery, bidding, imbalance factors, paths
requirements.txt           pinned versions (requirements.in = top-level packages)
data/raw/                  downloads (not committed)
data/manual/               events_zurich.csv (hand-made, one source URL per row)
data/processed/            clean tables (parquet), features.parquet, hourly_actuals.parquet
src/data/                  one loader per source (load_<source>.py), weather checks, target plots
src/features/              feature table + feature lists
src/models/                demand.py, price.py, common code
src/optimisation/          battery_lp.py – battery plan (mixed-integer program, SciPy/HiGHS)
src/decision/              bids.py – block plan → hourly auction bids
src/backtest/              run_backtest.py, analysis.py – settlement, strategies, tuning, sensitivities
src/pipeline.py            runs everything
notebooks/                 01_eda, 02_demand_model, 03_price_model, 04_backtest
models/                    trained models (joblib) and their settings (json)
web/                       web app (Bun + TanStack Router, Query and Table; see web/README.md)
api/                       small Python service the web app calls to re-plan with another battery
tests/                     pytest suite (loaders, leakage, optimiser, bids, backtest, app)
reports/                   report, metrics, predictions, backtest results, figures/, notes per step
docs/                      data sources, assumptions, data dictionary, auction timing, review log, TSO/DSO picture
```

## Install

Python **3.11**. On macOS, LightGBM needs OpenMP first: `brew install libomp`.

With pip:

```bash
python3.11 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

With uv:

```bash
uv venv --python 3.11 .venv
uv pip install --python .venv -r requirements.txt
```

(On Windows use `.venv\Scripts\python` instead of `.venv/bin/python`.)

## Run

All commands from the project folder.

```bash
.venv/bin/python -m src.pipeline --all                  # download, features, models, backtest, metrics
.venv/bin/python -m src.pipeline --all --skip-download  # same, from the files already in data/raw/ (no internet)
```

`--all` uses the **frozen** model settings in `models/*.json` (it does not redo the searches). Single steps (combine
as needed): `--data`, `--features`, `--models`, `--backtest`, `--metrics`, e.g.

```bash
.venv/bin/python -m src.pipeline --features --models
.venv/bin/python -m src.models.demand        # demand model only
.venv/bin/python -m src.models.price         # price model only
.venv/bin/python -m src.backtest.run_backtest --require-ml
```

Not part of `--all` (separate commands):

```bash
.venv/bin/python -m src.models.demand --experiments --tune   # redo the variant comparison and hyper-parameter search (slow)
.venv/bin/python -m src.models.price --experiments --tune    # same for the price model
.venv/bin/python reports/make_report_tables.py --fill reports/report.md   # rewrite the report tables from the result files
.venv/bin/jupyter nbconvert --to notebook --execute --inplace notebooks/01_eda.ipynb   # EDA notebook
```

**About `python -I`.** The project brief asked to run Python with `-I` (isolated mode). With `-I`, `python -m src...`
cannot find the project package (ModuleNotFoundError), so the modules are run **without** `-I`, always from the
project folder.

**Leakage test scope.** `tests/test_no_leakage.py` cuts and "poisons" the **processed** input tables after the
forecast time and rebuilds the features; it does not replay from the raw downloads. The raw-to-processed step is
covered by the loader tests and `reports/data_checks.md`.

Tests (172 tests):

```bash
.venv/bin/python -m pytest
```

App:

```bash
.venv/bin/python -m src.export.export_web    # write the app's data files to web/public/data/
cd web && bun install && bun run start        # web app + planning service, then open http://localhost:5173
```

Report tables (check that every table in the report matches the result files):

```bash
.venv/bin/python reports/make_report_tables.py --check reports/report.md
```

### Expected run times (laptop)

| Step | Time |
|---|---|
| Demand model (`src.models.demand`) | 8.3 min in the last run (`reports/model_notes_demand.md`) |
| Price model (`src.models.price`) | 4.7 min in the last run (`reports/model_notes_price.md`) |
| Downloads (`--data`) | not timed; the APIs are called with pauses to respect rate limits (Energy-Charts, Open-Meteo), so allow well over an hour on a first run |
| Features, backtest | not timed in the result files; the backtest prints its own duration |
| App start | a few seconds; planning one day takes well under a second |

## Plan tomorrow (live, from today's data)

The **Plan tomorrow** page (first tab) of the web app does the real daily job: on day D it downloads the data known today, builds
tomorrow's inputs with the same feature code, forecasts demand and price with the saved models, plans the battery
with the same tuned rules as the backtest and shows the hourly auction bids (CSV download). Small "what if" inputs
(temperature shift, holiday, gas price, demand correction, battery level) re-plan in a few seconds. Plans made
without what-ifs are kept in `data/live/log/` and compared with the real values once they are published (track
record).

Run it (Windows; on macOS/Linux use `.venv/bin/python`):

```bash
.venv\Scripts\python -m src.live.refresh                 # optional: download today's data now (about 2 minutes)
.venv\Scripts\python -m uvicorn api.server:app --port 8000
cd web && npm install && npm run dev                      # second terminal, open http://localhost:5173/#/live
```

The page has a **Get today's data** button, so the first command is optional. Downloads and caches go to
`data/live/` (not committed); `data/processed/` is never changed.

Code: `src/live/refresh.py` (downloads the last ~3 weeks from every source with the project's own loaders and
appends them to the stored tables), `src/live/plan.py` (gap filling, what-ifs, forecasts, plan), endpoints
`/api/live/*` in `api/server.py`, page `web/src/routes/Live.tsx`. Tests: `tests/test_live_refresh.py`,
`tests/test_live_plan.py` (on 15 Oct 2026 the live path reproduces the backtest's demand forecast and planner).
Build prompt: `prompts/live_tab_prompt.md`.

Limits:

- The models are the saved ones, trained on data until the end of September 2026. Retrain them for real use.
- The public ewz demand file arrives about 1.5 days late. The missing day is estimated with the same hours one week
  earlier and flagged "estimated" (a real DSO would use its own meters).
- Inputs that are not published yet at the time of the run (e.g. today's French price before noon, the Swiss load
  that Energy-Charts has reported wrongly since 16 Nov 2026) are left empty; the page lists them.
- The stored calendar ends on 31 Dec 2026, and some download addresses and yearly files are named up to 2026, so the
  refresh needs a small update for 2027.
- The weather forecast is the one available when you press the button; before about 09:00 some hours may come from
  an older model run than the backtest used.

## Monthly learning (retraining every month)

The live models keep learning. Once a month is over and its data is published (the ewz demand file arrives about
1.5 days late, so around the 3rd), both models are refit with that month added. They train on **all history since
2019** (an expanding window): nothing is dropped.

**Why all history and not a rolling window?** We tested it (`reports/window_test.md`): refitting every month from
October 2025 to October 2026, a 3-year window for demand and a 2-year window for price were both slightly *worse*
than all history (demand 4.74 vs 4.43 MW, worse in 11 of 13 months and most in December and January, when 3 winters
are too few; price 11.16 vs 10.33 EUR/MWh). The price model already gives recent days more weight (1-year
half-life). A rolling window is still one setting away: put a number of years in `config.yaml`
(`retraining: demand_window_years / price_window_years`).

**Safety check.** A candidate is first fitted on the data *before* the month and scored on that month, next to the
model in use. Only if it is at most 5 % worse is it refit with the month included and put in use; otherwise the old
model stays. **Every 3 months** the LightGBM hyper-parameters are searched again. All settings: `config.yaml`
(`retraining`).

```bash
.venv\Scripts\python -m src.models.retrain            # update if a new complete month exists
.venv\Scripts\python -m src.models.retrain --force    # run on the last complete month anyway
.venv\Scripts\python -m src.models.retrain --retune   # also search the hyper-parameters this time
.venv\Scripts\python -m src.models.window_test        # window test: rolling window vs all history
```

In the app, the **Plan tomorrow** page has a **Model updates** card (which model is in use, the last check, the log,
a button). The update also starts by itself after **Get today's data** when a month is due. Updated models are
saved to `data/live/models/<YYYY-MM>/` (not committed) with `current.json` (in use) and `log.json` (history); the
shipped models in `models/` are used until the first update.

## Before you publish

The repository is on GitHub (public) but the app is not deployed. The team must still decide on two data licences: Yahoo Finance data (`TTF=F`, gas) is for personal/educational use, and EEX auction data is for
research use. Processed series and feature columns derived from them are tracked in git
(`data/processed/gas_ttf_daily.parquet`, `co2_eua_daily.parquet`, `features.parquet`), and the app plots the gas
series. The clean fix is to replace the gas (and, if needed, CO₂) series with an HSG LSEG/Bloomberg export and to
rebuild. Until that is decided, consider making the repository private and do not deploy the app publicly.

## Deploy the app

`cd web && bun run build` writes a static site to `web/dist/`. It can be put on any static file host (for example
GitHub Pages) and shows every page except the live battery sliders, which need the Python planning service
(`api/server.py`). Details: [`web/README.md`](web/README.md). An earlier version of the app was built with
Streamlit; it was replaced by this web app and can still be found in the git history.

## Where the results are

| What | File |
|---|---|
| Report, one-pager, slides | `reports/report.md`, `day_ahead_planning.md`, `reports/slide_outline.md` |
| Model metrics (all models, per block, per period) | `reports/metrics.csv` (= `metrics_demand.csv` + `metrics_price.csv`) |
| Model notes (choices, experiments, drivers) | `reports/model_notes_demand.md`, `reports/model_notes_price.md` |
| Forecasts | `reports/predictions_demand.parquet`, `reports/predictions_price.parquet` |
| Backtest per day and strategy | `reports/backtest.csv` |
| Backtest summary, decomposition, sensitivities | `reports/backtest_summary.csv`, `backtest_decomposition.csv`, `backtest_*sensitivity*.csv` (incl. `backtest_ci_sensitivity.csv`, the block-bootstrap interval), `reports/backtest_notes.md` |
| Data checks | `reports/data_checks.md` |
| Figures | `reports/figures/` |
| Assumptions, data dictionary, sources | `docs/assumptions.md`, `docs/data_dictionary.md`, `docs/data_sources.md` |
| How Swissgrid settles imbalances (explainer) | `docs/swiss_grid_imbalance.md` |
| Independent reviews | `docs/review_log.md`, report Appendix B |

## Data licences and attribution

| Source | Licence / terms |
|---|---|
| Energy-Charts (Fraunhofer ISE): prices, Swiss power, forecasts | CC BY 4.0 – "Data: Energy-Charts.info" |
| Stadt Zürich open data: ewz grid load, ewz Netzebenen, car stock, school holidays | Open Government Data of the City of Zurich (open use with attribution) |
| MeteoSwiss open data (station Zürich-Fluntern) | Open data of the Federal Office of Meteorology and Climatology MeteoSwiss, attribution required |
| Open-Meteo (previous-runs forecasts, ERA5 archive) | CC BY 4.0 – "Weather data by Open-Meteo.com"; underlying models DWD ICON, ECMWF, JMA, Copernicus ERA5 |
| BFE (Swiss Federal Office of Energy): reservoir levels, EV charging stations | opendata.swiss, open use with source attribution |
| ECB EUR/CHF reference rates | ECB data, free reuse with source attribution |
| EEX EUA primary-auction results | EEX public auction reports, used for research only |
| Yahoo Finance `TTF=F` (gas) | **unofficial** fallback, personal/educational use only |
| OxCGRT COVID stringency index | Oxford COVID-19 Government Response Tracker, CC BY 4.0 |
| football-data.co.uk Swiss Super League results | free for personal/research use |
| `holidays` Python package | MIT licence |

Raw downloads are not committed; `python -m src.pipeline --data` fetches them again.
