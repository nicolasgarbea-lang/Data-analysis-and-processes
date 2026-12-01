"""Monthly rolling-window retraining (src/models/retrain.py): dates, windows, safety check and state.

The model fits are replaced by small stubs, so these tests run in seconds; the real fit is exercised by
`python -m src.models.retrain --force` and by src/models/window_test.py.
"""
import datetime as dt
import json

import numpy as np
import pandas as pd
import pytest

from src.models import retrain


@pytest.fixture
def tmp_models(tmp_path, monkeypatch):
    monkeypatch.setattr(retrain, "LIVE_MODELS", tmp_path / "models")
    return tmp_path / "models"


@pytest.fixture
def windows_3_2(monkeypatch):
    """Rolling windows of 3 (demand) and 2 (price) years, whatever config.yaml says."""
    real = retrain.settings
    monkeypatch.setattr(retrain, "settings", lambda: {**real(), "demand_window_years": 3.0, "price_window_years": 2.0})


def frame(start="2022-01-01", end="2026-10-31"):
    days = pd.date_range(start, end, freq="D")
    df = pd.DataFrame({"delivery_date": np.repeat(days, 6), "block": np.tile(np.arange(6), len(days))})
    df[retrain.dm.TARGET] = 300.0
    df[retrain.pm.TARGET] = 100.0
    df["demand_lag_7d_same_block"] = 310.0
    df["price_lag_7d_same_block"] = 120.0
    return df


class Const:
    def __init__(self, v):
        self.v = v

    def predict(self, rows):
        return np.full(len(rows), self.v)


def test_dates():
    assert retrain.last_complete_month(dt.date(2026, 12, 1)) == pd.Timestamp("2026-11-01")
    assert retrain.last_complete_month(dt.date(2027, 1, 15)) == pd.Timestamp("2026-12-01")
    assert retrain.months_between("2026-09", "2026-12") == 3
    assert retrain.months_between("2026-11", "2026-11") == 0


def test_window_rows_keeps_years_and_known_targets():
    df = frame()
    df.loc[df["delivery_date"] == "2026-10-31", retrain.dm.TARGET] = np.nan
    w = retrain.window_rows(df, pd.Timestamp("2026-10-31"), 3, "demand")
    assert w["delivery_date"].max() == pd.Timestamp("2026-10-30")          # missing actuals are dropped
    assert w["delivery_date"].min() > pd.Timestamp("2023-10-31")           # only the last 3 years
    w2 = retrain.window_rows(df, pd.Timestamp("2026-10-31"), 2, "price")
    assert w2["delivery_date"].min() > pd.Timestamp("2024-10-31")


def test_window_all_history():
    df = frame()
    w = retrain.window_rows(df, pd.Timestamp("2026-10-31"), None, "demand")
    assert w["delivery_date"].min() == pd.Timestamp("2022-01-01")
    assert retrain._years(None) is None and retrain._years("all") is None and retrain._years(3) == 3.0


def test_due_uses_state(tmp_models):
    assert retrain.due(dt.date(2026, 12, 3)) == "2026-11"                   # base month 2026-09
    retrain._write_json(tmp_models / "current.json", {"month": "2026-11"})
    assert retrain.due(dt.date(2026, 12, 3)) is None
    assert retrain.due(dt.date(2027, 1, 3)) == "2026-12"


def test_waiting_when_month_incomplete(tmp_models, monkeypatch):
    df = frame(end="2026-11-30")
    df.loc[df["delivery_date"] >= "2026-11-25", retrain.dm.TARGET] = np.nan  # ewz file not complete yet
    monkeypatch.setattr(retrain, "feature_table", lambda m1, tables=None: df)
    res = retrain.run_update(today=dt.date(2026, 12, 1))
    assert res["result"] == "waiting" and "not complete" in res["detail"]
    assert not (tmp_models / "log.json").exists()


def test_safety_check_accepts_better_and_keeps_worse(tmp_models, windows_3_2, monkeypatch):
    df = frame(end="2026-11-30")
    monkeypatch.setattr(retrain, "feature_table", lambda m1, tables=None: df)
    # current models: demand misses by 10, price by 5; candidates: demand misses by 2 (better), price by 20 (worse)
    monkeypatch.setattr(retrain, "current_model", lambda t: Const(310.0 if t == "demand" else 105.0))
    fits = []

    def fake_fit(mod):
        def fit(train, params, cfg=None, quantiles=True):
            fits.append((mod.__name__.rsplit(".", 1)[-1], train["delivery_date"].min(), train["delivery_date"].max()))
            return Const(302.0 if mod is retrain.dm else 120.0)
        return fit
    monkeypatch.setattr(retrain.dm, "fit_best", fake_fit(retrain.dm))
    monkeypatch.setattr(retrain.pm, "fit_best", fake_fit(retrain.pm))
    monkeypatch.setattr(retrain.joblib, "dump", lambda obj, f, compress=3: f.write_bytes(b"x"))

    res = retrain.run_update(today=dt.date(2026, 12, 3))
    by = {r["target"]: r for r in res["models"]}
    assert by["demand"]["accepted"] and not by["price"]["accepted"]
    assert by["demand"]["mae_new"] == 2.0 and by["demand"]["mae_current"] == 10.0
    assert res["result"] == "updated" and res["retuned"] is False            # 2 months after the base: no re-tune

    # check fits stop before November (fair), the final demand fit includes November, windows are 3 / 2 years
    demand_fits = [f for f in fits if f[0] == "demand"]
    assert demand_fits[0][2] <= pd.Timestamp("2026-10-30") and demand_fits[1][2] == pd.Timestamp("2026-11-30")
    assert demand_fits[1][1] > pd.Timestamp("2023-11-30")
    price_check = [f for f in fits if f[0] == "price"][0]
    assert price_check[1] > pd.Timestamp("2024-10-31")
    assert len([f for f in fits if f[0] == "price"]) == 1                    # rejected: no final refit

    state = json.loads((tmp_models / "current.json").read_text())
    assert state["month"] == "2026-11" and state["models"]["demand"]["version"] == "2026-11"
    assert "price" not in state["models"]                                    # price keeps the shipped model
    assert (tmp_models / "2026-11" / "demand_best.joblib").exists()
    assert len(retrain.read_log()) == 1
    # nothing new afterwards
    assert retrain.run_update(today=dt.date(2026, 12, 20))["result"] == "up to date"


def test_retune_every_three_months(tmp_models, monkeypatch):
    df = frame(end="2026-12-31")
    monkeypatch.setattr(retrain, "feature_table", lambda m1, tables=None: df)
    monkeypatch.setattr(retrain, "current_model", lambda t: Const(0.0))
    monkeypatch.setattr(retrain.dm, "fit_best", lambda *a, **k: Const(300.0))
    monkeypatch.setattr(retrain.pm, "fit_best", lambda *a, **k: Const(100.0))
    tuned = []
    monkeypatch.setattr(retrain.dm, "tune", lambda df, p, **k: tuned.append("demand") or p)
    monkeypatch.setattr(retrain.pm, "tune", lambda df, p, **k: tuned.append("price") or p)
    monkeypatch.setattr(retrain.joblib, "dump", lambda obj, f, compress=3: f.write_bytes(b"x"))
    res = retrain.run_update(today=dt.date(2027, 1, 4))                      # 2026-09 -> 2026-12 = 3 months
    assert res["retuned"] and tuned == ["demand", "price"]
    assert json.loads((tmp_models / "current.json").read_text())["last_retune_month"] == "2026-12"


def test_overview_without_updates(tmp_models):
    ov = retrain.overview(today=dt.date(2026, 12, 3))
    assert ov["current"]["demand"]["version"] == "shipped"
    assert ov["due_month"] == "2026-11" and ov["log"] == []
    assert "demand_window_years" in ov["settings"] and "price_window_years" in ov["settings"]


def test_config_uses_all_history():
    """The window test found all history better than 3 / 2-year windows; config.yaml uses all history."""
    s = retrain.settings()
    assert s["demand_window_years"] is None and s["price_window_years"] is None


def test_all_history_update_trains_from_the_start(tmp_models, monkeypatch):
    df = frame(end="2026-11-30")
    monkeypatch.setattr(retrain, "feature_table", lambda m1, tables=None: df)
    monkeypatch.setattr(retrain, "current_model", lambda t: Const(0.0))
    starts = []
    def fit(train, params, cfg=None, quantiles=True):
        starts.append(train["delivery_date"].min())
        return Const(300.0)
    monkeypatch.setattr(retrain.dm, "fit_best", fit)
    monkeypatch.setattr(retrain.pm, "fit_best", fit)
    monkeypatch.setattr(retrain.joblib, "dump", lambda obj, f, compress=3: f.write_bytes(b"x"))
    retrain.run_update(today=dt.date(2026, 12, 3))
    assert starts and all(s == pd.Timestamp("2022-01-01") for s in starts)   # nothing dropped
