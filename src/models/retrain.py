"""Monthly retraining of the live forecast models.

Once a month is complete (its actual demand and prices are published, around the 3rd of the next month), each
model is refit with that month added. config.yaml (`retraining`) sets the training window per model: "all"
(the default, an expanding window: all history since 2019) or a number of years (a rolling window: the oldest
month drops out). src/models/window_test.py showed 3-year demand and 2-year price windows to be slightly worse
than all history (reports/window_test.md).

Safety check, per model (fair, because the candidate never saw the month it is judged on):
  1. fit a candidate on the window that ends just before the month,
  2. compare its error on the month with the error of the model in use (fitted even earlier),
  3. only if the candidate is at most `tolerance` worse, refit it on the window including the month and use it.
Every `retune_every_months` months the LightGBM hyper-parameters are searched again on the window first.

Models are saved to data/live/models/<YYYY-MM>/ (not committed; YYYY-MM = last month of data). The file
current.json says which version each target uses, log.json keeps every update. Without any update the shipped
models in models/ are used. The live plan (src/live/plan.py) loads the current models through `current_model`.

Run by hand:  python -m src.models.retrain            (only if a new complete month exists)
              python -m src.models.retrain --force    (run on the last complete month even if not new or
                                                       not complete yet)
              python -m src.models.retrain --retune   (force a hyper-parameter search this time)
The web app starts it by itself after "Get today's data" when an update is due, and has a button for it.
"""
from __future__ import annotations

import argparse
import copy
import datetime as dt
import json
import threading
import time
import traceback
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

from src.config import ROOT, load_config
from src.models import demand as dm
from src.models import price as pm
from src.models.common import mae

LIVE_MODELS = ROOT / "data" / "live" / "models"
TARGETS = {"demand": dm, "price": pm}
NAIVE_COL = {"demand": "demand_lag_7d_same_block", "price": "price_lag_7d_same_block"}
UNIT = {"demand": "MW", "price": "EUR/MWh"}

_LOCK = threading.Lock()
_STATUS: dict = {"running": False, "step": None, "started_utc": None, "error": None}


# ----------------------------------------------------------------------------------------------
# settings, dates and windows
# ----------------------------------------------------------------------------------------------
def _years(v):
    """Window length in years; null / "all" in config.yaml = all history (an expanding window)."""
    return None if v is None or str(v).lower() == "all" else float(v)


def settings() -> dict:
    r = load_config().get("retraining", {}) or {}
    return {
        "demand_window_years": _years(r.get("demand_window_years", 3)),
        "price_window_years": _years(r.get("price_window_years", 2)),
        "tolerance": float(r.get("tolerance", 0.05)),
        "retune_every_months": int(r.get("retune_every_months", 3)),
        "retune_trials": int(r.get("retune_trials", 15)),
        "min_complete_share": float(r.get("min_complete_share", 0.98)),
        "auto_after_download": bool(r.get("auto_after_download", True)),
        "base_month": str(r.get("base_month", "2026-09")),
    }


def month_key(m: pd.Timestamp) -> str:
    return f"{pd.Timestamp(m):%Y-%m}"


def months_between(a: str, b: str) -> int:
    """Number of months from month key a to month key b (b later = positive)."""
    pa, pb = pd.Period(a, "M"), pd.Period(b, "M")
    return (pb - pa).n


def last_complete_month(today: dt.date) -> pd.Timestamp:
    """First day of the calendar month before `today`."""
    first = pd.Timestamp(today).replace(day=1)
    return (first - pd.Timedelta(days=1)).replace(day=1)


def window_start(until: pd.Timestamp, years: float) -> pd.Timestamp:
    return pd.Timestamp(until) - pd.Timedelta(days=round(365.25 * years))


def window_rows(df: pd.DataFrame, until, years: float | None, target: str) -> pd.DataFrame:
    """Rows with delivery_date in (until − years, until] that have an actual value of the target
    (years=None: all rows up to `until`)."""
    until = pd.Timestamp(until)
    col = TARGETS[target].TARGET
    d = df["delivery_date"]
    keep = (d <= until) & df[col].notna()
    if years is not None:
        keep &= d > window_start(until, years)
    return df[keep]


# ----------------------------------------------------------------------------------------------
# state: which model is in use, and the log
# ----------------------------------------------------------------------------------------------
def _read_json(f: Path, default):
    try:
        return json.loads(f.read_text(encoding="utf-8")) if f.exists() else default
    except (OSError, ValueError):
        return default


def _write_json(f: Path, data) -> None:
    f.parent.mkdir(parents=True, exist_ok=True)
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=2, default=str), encoding="utf-8")
    tmp.replace(f)


def read_state() -> dict:
    return _read_json(LIVE_MODELS / "current.json", {})


def read_log() -> list[dict]:
    return _read_json(LIVE_MODELS / "log.json", [])


def base_info(target: str) -> dict:
    s = settings()
    return {"version": "shipped", "data_until_month": s["base_month"], "window": "all data since 2019",
            "window_years": None, "updated_utc": None}


def current_info(target: str) -> dict:
    return read_state().get("models", {}).get(target) or base_info(target)


def current_model(target: str):
    """The model in use for `target`: the newest accepted update, else the shipped model."""
    info = read_state().get("models", {}).get(target)
    if info:
        f = LIVE_MODELS / info["version"] / f"{target}_best.joblib"
        if f.exists():
            return joblib.load(f)
    return joblib.load(ROOT / load_config()["paths"]["models"] / f"{target}_best.joblib")


def model_before(target: str, month: str):
    """(model, version) in use while `month` ("YYYY-MM") was forecast: the newest accepted update trained on data
    up to an EARLIER month, else the shipped model. The battery replay of finished months (src.live.replay) uses it
    so a month is never forecast by a model that has seen it."""
    if month <= settings()["base_month"]:
        raise ValueError(f"{month}: the shipped models were trained on it; it cannot be replayed out of sample")
    versions = sorted(p.name for p in LIVE_MODELS.glob("????-??")
                      if p.name < month and (p / f"{target}_best.joblib").exists())
    if versions:
        return joblib.load(LIVE_MODELS / versions[-1] / f"{target}_best.joblib"), versions[-1]
    return joblib.load(ROOT / load_config()["paths"]["models"] / f"{target}_best.joblib"), "shipped"


def current_params(target: str) -> dict:
    info = read_state().get("models", {}).get(target)
    if info:
        f = LIVE_MODELS / info["version"] / f"{target}_best_params.json"
        if f.exists():
            return json.loads(f.read_text(encoding="utf-8"))
    params = TARGETS[target].load_params()
    params["seed"] = load_config()["random_seed"]
    return params


def last_month_done() -> str:
    return read_state().get("month") or settings()["base_month"]


def last_retune_month() -> str:
    return read_state().get("last_retune_month") or settings()["base_month"]


def due(today: dt.date | None = None) -> str | None:
    """Month key of the update that is due (the last complete calendar month), or None if it was done."""
    today = today or _today()
    m = month_key(last_complete_month(today))
    return m if months_between(last_month_done(), m) > 0 else None


def _today() -> dt.date:
    from src.live.refresh import zurich_today
    return zurich_today()


# ----------------------------------------------------------------------------------------------
# data
# ----------------------------------------------------------------------------------------------
def feature_table(month_end: pd.Timestamp, tables: dict | None = None) -> pd.DataFrame:
    """Features for every delivery day of the longest window that ends with `month_end`, built from the newest
    tables (the live download cache: stored history + the latest data)."""
    from src.features import build_features as bf
    from src.live import refresh as lr
    if tables is None:
        cached = lr.load_cached_tables()
        tables = cached[0] if cached is not None else lr.refresh_tables()[0]
    s = settings()
    ys = [s["demand_window_years"], s["price_window_years"]]
    if any(y is None for y in ys):                                    # all history: every day since the start
        feat = bf.build_features(tables, pd.date_range(bf.FIRST_DELIVERY, month_end, freq="D"))
    else:
        first = window_start(month_end, max(ys)) - pd.Timedelta(days=35)   # one extra month for the safety check
        feat = bf.build_features(tables, pd.date_range(first, month_end, freq="D"))
    feat["delivery_date"] = pd.to_datetime(feat["delivery_date"]).dt.tz_localize(None).dt.normalize()
    return feat.sort_values(["delivery_date", "block"]).reset_index(drop=True)


def complete_share(feat: pd.DataFrame, m0: pd.Timestamp, m1: pd.Timestamp) -> dict:
    rows = feat[(feat["delivery_date"] >= m0) & (feat["delivery_date"] <= m1)]
    n = (m1 - m0).days + 1
    return {t: float(rows[TARGETS[t].TARGET].notna().sum()) / (6 * n) for t in TARGETS}


# ----------------------------------------------------------------------------------------------
# one model
# ----------------------------------------------------------------------------------------------
def update_target(target: str, feat: pd.DataFrame, m0: pd.Timestamp, m1: pd.Timestamp, retune: bool,
                  s: dict, out_dir: Path, step=lambda msg: None) -> dict:
    """Safety check + (if accepted) refit on the window that includes the month. Returns the log record."""
    mod = TARGETS[target]
    years = s[f"{target}_window_years"]
    lag = pd.Timedelta(days=mod.TARGET_LAG_DAYS)
    params = copy.deepcopy(current_params(target))
    t0 = time.time()

    month = feat[(feat["delivery_date"] >= m0) & (feat["delivery_date"] <= m1) & feat[mod.TARGET].notna()]
    y = month[mod.TARGET].to_numpy(float)
    check_until = m0 - lag                      # what was known when the first forecast of the month was made
    train_check = window_rows(feat, check_until, years, target)

    if retune:
        step(f"{target}: searching hyper-parameters on the window ({s['retune_trials']} trials)")
        params = mod.tune(feat, params, n_trials=s["retune_trials"], train_df=train_check, ladder=False)

    step(f"{target}: safety check on {month_key(m0)}")
    cand = mod.fit_best(train_check, params, quantiles=False)
    mae_new = mae(y, cand.predict(month))
    mae_cur = mae(y, current_model(target).predict(month))
    naive = month[NAIVE_COL[target]].to_numpy(float)
    ok = np.isfinite(naive)
    mae_naive = mae(y[ok], naive[ok]) if ok.any() else None
    accepted = bool(mae_new <= mae_cur * (1 + s["tolerance"]))

    rec = {"target": target, "unit": UNIT[target], "window_years": years, "rows_check": int(len(train_check)),
           "blocks_scored": int(len(month)), "mae_new": round(float(mae_new), 3), "mae_current": round(float(mae_cur), 3),
           "mae_naive": None if mae_naive is None else round(float(mae_naive), 3),
           "current_version": current_info(target)["version"], "retuned": bool(retune), "accepted": accepted}
    if accepted:
        step(f"{target}: refitting on the window up to {m1:%d %b %Y}")
        train_final = window_rows(feat, m1, years, target)
        final = mod.fit_best(train_final, params, quantiles=True)
        out_dir.mkdir(parents=True, exist_ok=True)
        joblib.dump(final, out_dir / f"{target}_best.joblib", compress=3)
        (out_dir / f"{target}_best_params.json").write_text(json.dumps(params, indent=2), encoding="utf-8")
        rec.update(rows_final=int(len(train_final)),
                   window_from=str(train_final["delivery_date"].min().date()),
                   window_to=str(train_final["delivery_date"].max().date()))
    rec["seconds"] = round(time.time() - t0, 1)
    return rec


# ----------------------------------------------------------------------------------------------
# the monthly update
# ----------------------------------------------------------------------------------------------
def run_update(today: dt.date | None = None, force: bool = False, retune: bool | None = None,
               tables: dict | None = None, step=lambda msg: None) -> dict:
    """Run the update for the last complete month. Returns a summary (also appended to log.json unless the
    month was skipped)."""
    s = settings()
    today = today or _today()
    m0 = last_complete_month(today)
    m1 = m0 + pd.offsets.MonthEnd(0)
    key = month_key(m0)
    now = pd.Timestamp.now(tz="UTC").isoformat()
    if not force and due(today) is None:
        return {"month": key, "result": "up to date", "at_utc": now}

    step(f"building features up to {m1:%d %b %Y}")
    feat = feature_table(m1, tables)
    share = complete_share(feat, m0, m1)
    if not force and min(share.values()) < s["min_complete_share"]:
        return {"month": key, "result": "waiting",
                "detail": f"{key} is not complete yet (demand {share['demand']:.0%}, price {share['price']:.0%} of the "
                          f"blocks have actual values); the ewz demand file is published about 1.5 days late",
                "at_utc": now}

    if retune is None:
        retune = months_between(last_retune_month(), key) >= s["retune_every_months"]
    out_dir = LIVE_MODELS / key
    records = [update_target(t, feat, m0, m1, retune, s, out_dir, step) for t in TARGETS]

    state = read_state()
    models = state.get("models", {})
    for r in records:
        if r["accepted"]:
            models[r["target"]] = {"version": key, "data_until_month": key, "window_years": r["window_years"],
                                   "window": f"{r['window_from']} to {r['window_to']}", "updated_utc": now}
    state.update(models=models, month=key)
    if retune:
        state["last_retune_month"] = key
    _write_json(LIVE_MODELS / "current.json", state)

    entry = {"month": key, "at_utc": now, "result": "updated" if any(r["accepted"] for r in records) else "kept",
             "complete_share": {k: round(v, 3) for k, v in share.items()}, "retuned": bool(retune), "models": records}
    log = read_log()
    log.append(entry)
    _write_json(LIVE_MODELS / "log.json", log)
    try:                                   # make the live plan pick up the new models
        from src.live import plan as lp
        lp.load_models.cache_clear()
    except Exception:  # noqa: BLE001
        pass
    return entry


# ----------------------------------------------------------------------------------------------
# background run for the web app
# ----------------------------------------------------------------------------------------------
def status() -> dict:
    return dict(_STATUS)


def start_background(force: bool = False, retune: bool | None = None, only_if_due: bool = False) -> bool:
    """Start `run_update` in a thread. Returns False if one is already running (or nothing is due)."""
    if only_if_due and due() is None:
        return False
    if not _LOCK.acquire(blocking=False):
        return False

    def work():
        _STATUS.update(running=True, step="starting", started_utc=pd.Timestamp.now(tz="UTC").isoformat(),
                       error=None, last=None)
        try:
            res = run_update(force=force, retune=retune, step=lambda m: _STATUS.update(step=m))
            _STATUS["last"] = {k: res.get(k) for k in ("month", "result", "detail", "at_utc")}
        except Exception as e:  # noqa: BLE001 - shown in the app
            traceback.print_exc()
            _STATUS["error"] = f"{type(e).__name__}: {str(e)[:300]}"
        finally:
            _STATUS.update(running=False, step=None)
            _LOCK.release()

    threading.Thread(target=work, daemon=True, name="monthly-retrain").start()
    return True


def overview(today: dt.date | None = None) -> dict:
    """Everything the app shows in its "Model updates" card."""
    s = settings()
    today = today or _today()
    return {"settings": s, "current": {t: current_info(t) for t in TARGETS}, "month_done": last_month_done(),
            "due_month": due(today), "next_retune_after": str(pd.Period(last_retune_month(), "M") + s["retune_every_months"]),
            "status": status(), "log": list(reversed(read_log()))[:24]}


def main(argv=None):
    ap = argparse.ArgumentParser(description="Monthly rolling-window retraining of the live models")
    ap.add_argument("--force", action="store_true", help="run on the last complete month even if done or incomplete")
    ap.add_argument("--retune", action="store_true", help="search hyper-parameters again this time")
    a = ap.parse_args(argv)
    res = run_update(force=a.force, retune=True if a.retune else None, step=lambda m: print(f"[retrain] {m}", flush=True))
    print(json.dumps(res, indent=2, default=str))


if __name__ == "__main__":
    main()
