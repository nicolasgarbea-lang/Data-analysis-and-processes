"""Finished months after the backtest, for the battery investment replay.

The backtest inputs (data/processed/, reports/predictions_*.parquet) end with the test month (config
periods.test_end). Every calendar month that is over after it is rebuilt from the live download cache
(src/live/refresh.py) and stored in data/live/replay/<YYYY-MM>/ (not committed), so the investment page replays a
battery on it too: the replay period grows by one month every month.

Per month:
* hours      - hourly demand, price and EUR/CHF (the builder of data/processed/hourly_actuals.parquet)
* blocks     - the block rows the planner reads (the builder of the backtest's feature table)
* forecasts  - demand and price from the model in use BEFORE the month (src.models.retrain.model_before: the newest
               monthly update trained on earlier months, else the shipped models), so the month is out of sample
               like the rolling backtest months.

A month is stored once its data is complete by the rule monthly learning uses (config retraining.min_complete_share
of the blocks have actual demand and price). Days without a full set of hourly actuals or forecasts are left out.
While a month is recent, a later download that completes more of its days rebuilds it.

``context()`` points the backtest engine at the stored history plus these months, like the live planner's
``live_context``, holding ``run_backtest.ENGINE_LOCK``.

Run by hand:  python -m src.live.replay      (store every finished month the newest download covers)
"""
from __future__ import annotations

import datetime as dt
import json
import threading
from contextlib import contextmanager
from functools import lru_cache

import numpy as np
import pandas as pd

from src.backtest import run_backtest as rb
from src.live import plan as lp
from src.live import refresh as lr

REPLAY_DIR = lr.LIVE_DIR / "replay"
PARTS = ("blocks", "hours", "forecasts")
RETRY_DAYS = 60            # rebuild an incomplete month while it ended at most this many days ago
_ACTIVE = threading.local()


# ---------------------------------------------------------------------------
# which months
# ---------------------------------------------------------------------------
def first_month() -> str:
    """The first month after the backtest period."""
    return str(pd.Period(rb._periods_cfg()["test_end"], freq="M") + 1)


def finished_months(today: dt.date | None = None) -> list[str]:
    """Calendar months after the backtest period that are over (the current month is not), oldest first."""
    last = pd.Period(pd.Timestamp(today or lr.zurich_today()), freq="M") - 1
    first = pd.Period(first_month(), freq="M")
    return [str(m) for m in pd.period_range(first, last, freq="M")] if last >= first else []


def read_info(month: str) -> dict | None:
    f = REPLAY_DIR / month / "info.json"
    try:
        return json.loads(f.read_text(encoding="utf-8")) if f.exists() else None
    except (OSError, ValueError):
        return None


def stored_months() -> list[str]:
    """Finished months after the backtest that are stored for the replay, oldest first."""
    if not REPLAY_DIR.exists():
        return []
    return sorted(p.name for p in REPLAY_DIR.glob("????-??") if (p / "info.json").exists())


def latest_tables() -> dict | None:
    """Tables of the newest download: today's cache, else the latest earlier one (None if there is none)."""
    root = lr.processed_root(lr.zurich_today()).parent
    folders = sorted((p.name for p in root.glob("????-??-??") if p.is_dir()), reverse=True) if root.exists() else []
    for name in folders:
        cached = lr.load_cached_tables(dt.date.fromisoformat(name))
        if cached is not None:
            return cached[0]
    return None


# ---------------------------------------------------------------------------
# build and store one month
# ---------------------------------------------------------------------------
def build_month(tables: dict, month: str) -> dict | None:
    """Hours, blocks and out-of-sample forecasts of `month` from the live tables; None while the month is not
    complete (fewer than config retraining.min_complete_share of its blocks have actual demand and price)."""
    from src.features import build_features as bf
    from src.models import retrain

    period = pd.Period(month, freq="M")
    first, last = period.start_time.date(), period.end_time.date()
    days = pd.date_range(first, last, freq="D")
    feats = bf.build_features(tables, days)
    when = pd.to_datetime(feats["delivery_date"])
    if when.dt.tz is not None:
        when = when.dt.tz_localize(None)
    feats["delivery_date"] = when.dt.normalize()
    share = retrain.complete_share(feats, pd.Timestamp(first), pd.Timestamp(last))
    if min(share.values()) < retrain.settings()["min_complete_share"]:
        return None

    hourly = lp.hourly_frame(tables, first, last)
    hourly["delivery_date"] = pd.to_datetime(hourly["delivery_date"]).dt.date
    day_of = feats["delivery_date"].dt.date
    ok = []
    for d in days.date:
        h, b = hourly[hourly["delivery_date"] == d], feats[day_of == d]
        if len(h) != rb.expected_hours(d) or len(b) != 6:
            continue
        if np.isfinite(h[["price_eur_mwh", "demand_mw", "eurchf"]].to_numpy(float)).all() and \
                np.isfinite(b[["demand_mw", "price_eur_mwh"]].to_numpy(float)).all():
            ok.append(d)

    models, versions = {}, {}
    for target in ("demand", "price"):
        models[target], versions[target] = retrain.model_before(target, month)
    rows = feats[day_of.isin(ok)].sort_values(["delivery_date", "block"]).reset_index(drop=True)
    fc = lp.forecast(rows, models=models) if len(rows) else pd.DataFrame(columns=["delivery_date"])
    fc["split"] = "replay"
    if len(fc):
        cols = ["demand_ml_mw", "price_ml_eur_mwh"]
        good = fc.groupby("delivery_date")[cols].apply(lambda g: bool(np.isfinite(g.to_numpy(float)).all()))
        ok = [d for d in ok if good.get(d, False)]

    rows["delivery_date"] = rows["delivery_date"].dt.date
    return {
        "blocks": rows[rows["delivery_date"].isin(ok)][rb.ENGINE_FEATURE_COLS].reset_index(drop=True),
        "hours": hourly[hourly["delivery_date"].isin(ok)].reset_index(drop=True),
        "forecasts": fc[fc["delivery_date"].isin(ok)].reset_index(drop=True),
        "info": {"month": month, "days": len(ok), "days_in_month": len(days), "models": versions,
                 "complete_share": {k: round(v, 3) for k, v in share.items()},
                 "built_utc": pd.Timestamp.now(tz="UTC").strftime("%Y-%m-%dT%H:%M:%SZ")},
    }


def _save(month: str, part: dict) -> None:
    folder = REPLAY_DIR / month
    folder.mkdir(parents=True, exist_ok=True)
    for name in PARTS:
        tmp = folder / f"{name}.tmp.parquet"
        part[name].to_parquet(tmp, index=False)
        tmp.replace(folder / f"{name}.parquet")
    tmp = folder / "info.tmp.json"                       # written last: a month counts once info.json exists
    tmp.write_text(json.dumps(part["info"], indent=2), encoding="utf-8")
    tmp.replace(folder / "info.json")


def _needs_build(month: str, today: dt.date) -> bool:
    info = read_info(month)
    if info is None:
        return True
    ended = pd.Period(month, freq="M").end_time.date()
    return info["days"] < info["days_in_month"] and (today - ended).days <= RETRY_DAYS


def update(tables: dict | None = None, today: dt.date | None = None) -> dict:
    """Store every finished month after the backtest whose data is complete; rebuild a recent month when the
    newer download completes more of its days. Returns {"added": [...], "rebuilt": [...]}."""
    today = today or lr.zurich_today()
    out = {"added": [], "rebuilt": []}
    months = [m for m in finished_months(today) if _needs_build(m, today)]
    if not months:
        return out
    tables = tables if tables is not None else latest_tables()
    if tables is None:
        return out
    for month in months:
        old = read_info(month)
        part = build_month(tables, month)
        if part is None or part["info"]["days"] == 0 or (old and part["info"]["days"] <= old["days"]):
            continue
        with rb.ENGINE_LOCK:                              # no replay reads the files while they are replaced
            _save(month, part)
        out["rebuilt" if old else "added"].append(month)
    return out


# ---------------------------------------------------------------------------
# the engine's view: stored history + stored months
# ---------------------------------------------------------------------------
def _stamp() -> tuple:
    return tuple((m, (REPLAY_DIR / m / "info.json").stat().st_mtime_ns) for m in stored_months())


def _read(months: list[str], name: str) -> pd.DataFrame:
    return pd.concat([pd.read_parquet(REPLAY_DIR / m / f"{name}.parquet") for m in months], ignore_index=True)


@lru_cache(maxsize=2)
def _inputs(stamp: tuple) -> tuple[dict, dict]:
    """(load_data, forecast index) of the history plus the stored months (keyed by the months' file times)."""
    base, base_idx = rb.load_data(), rb._forecast_index(False)
    months = [m for m, _ in stamp]
    if not months:
        return base, base_idx
    ext = rb.engine_data(_read(months, "blocks"), _read(months, "hours"))
    fc = _read(months, "forecasts")
    fc["delivery_date"] = pd.to_datetime(fc["delivery_date"].astype(str)).dt.date
    idx = {d: g.sort_values("block").reset_index(drop=True) for d, g in fc.groupby("delivery_date")}
    data = {
        "features": pd.concat([base["features"], ext["features"]], ignore_index=True),
        "blocks": {**base["blocks"], **ext["blocks"]},
        "hours": {**base["hours"], **ext["hours"]},
        "dates": sorted(set(base["dates"]) | set(ext["dates"])),
        "daytype": {**base["daytype"], **ext["daytype"]},
        "price_dev": {**base["price_dev"], **ext["price_dev"]},
    }
    return data, {**base_idx, **idx}


@contextmanager
def context():
    """Point the backtest engine at the history plus the stored months for the duration of the block."""
    with rb.ENGINE_LOCK:
        if getattr(_ACTIVE, "on", False):                 # already inside (same thread)
            yield
            return
        data, idx = _inputs(_stamp())
        old = (rb.load_data, rb._forecast_index)
        rb.load_data = lambda: data
        rb._forecast_index = lambda require_ml=False: idx
        _ACTIVE.on = True
        try:
            yield
        finally:
            rb.load_data, rb._forecast_index = old
            _ACTIVE.on = False


def main() -> None:
    out = update()
    print(f"stored months: {', '.join(stored_months()) or 'none'}")
    print(f"added: {', '.join(out['added']) or 'none'}; rebuilt: {', '.join(out['rebuilt']) or 'none'}")


if __name__ == "__main__":
    main()
