"""Tests for the finished months of the battery investment replay (src/live/replay.py).

A month after the backtest is rebuilt from the live download cache. The data tests rebuild October 2026 (the test
month, which the stored backtest files also hold) through the same path and compare.
"""
from __future__ import annotations

import datetime as dt

import joblib
import numpy as np
import pandas as pd
import pytest

from src.backtest import run_backtest as rb
from src.live import replay
from src.models import retrain


def test_finished_months_start_after_the_backtest():
    assert replay.first_month() == "2026-11"
    assert replay.finished_months(dt.date(2026, 11, 20)) == []
    assert replay.finished_months(dt.date(2026, 12, 2)) == ["2026-11"]
    assert replay.finished_months(dt.date(2027, 2, 1)) == ["2026-11", "2026-12", "2027-01"]


def test_model_before_never_uses_a_model_that_saw_the_month(tmp_path, monkeypatch):
    monkeypatch.setattr(retrain, "LIVE_MODELS", tmp_path)
    for version in ["2026-10", "2026-11"]:
        (tmp_path / version).mkdir()
        joblib.dump({"version": version}, tmp_path / version / "demand_best.joblib")
    assert retrain.model_before("demand", "2026-11")[1] == "2026-10"
    assert retrain.model_before("demand", "2026-12")[1] == "2026-11"
    with pytest.raises(ValueError):
        retrain.model_before("demand", "2026-09")          # the shipped models were trained on it


def _part(month: str, days: int, days_in_month: int = 30) -> dict:
    return {"blocks": pd.DataFrame({"delivery_date": [dt.date(2026, 11, 1)], "block": [0]}),
            "hours": pd.DataFrame({"delivery_date": [dt.date(2026, 11, 1)]}),
            "forecasts": pd.DataFrame({"delivery_date": [dt.date(2026, 11, 1)]}),
            "info": {"month": month, "days": days, "days_in_month": days_in_month}}


def test_update_adds_a_month_once_and_rebuilds_it_only_with_more_days(tmp_path, monkeypatch):
    monkeypatch.setattr(replay, "REPLAY_DIR", tmp_path)
    today = dt.date(2026, 12, 5)
    built = iter([None, _part("2026-11", 28), _part("2026-11", 28), _part("2026-11", 30)])
    calls = []

    def fake_build(tables, month):
        calls.append(month)
        return next(built)

    monkeypatch.setattr(replay, "build_month", fake_build)
    assert replay.update({}, today) == {"added": [], "rebuilt": []}            # not complete yet
    assert replay.stored_months() == []
    assert replay.update({}, today) == {"added": ["2026-11"], "rebuilt": []}
    assert replay.update({}, today) == {"added": [], "rebuilt": []}            # no new days
    assert replay.update({}, today) == {"added": [], "rebuilt": ["2026-11"]}   # data completed
    n = len(calls)
    assert replay.update({}, today) == {"added": [], "rebuilt": []}
    assert len(calls) == n                                                      # complete: not built again


@pytest.fixture(scope="module")
def live_tables():
    tables = replay.latest_tables()
    if tables is None:
        pytest.skip("no live download cache (data/live/processed)")
    return tables


@pytest.fixture(scope="module")
def october(live_tables):
    part = replay.build_month(live_tables, "2026-10")
    if part is None:
        pytest.skip("the live download cache does not cover October 2026")
    return part


def test_rebuilt_month_matches_the_stored_history(october):
    base = rb.load_data()
    assert october["info"]["days"] == 31 and october["info"]["models"] == {"demand": "shipped", "price": "shipped"}
    cols = ["hours_in_block", "demand_mw", "price_eur_mwh", "demand_lag_7d_same_block", "price_lag_7d_same_block",
            "price_lag_1d_same_block", "actual_eurchf"]
    for d, b in october["blocks"].groupby("delivery_date"):
        np.testing.assert_allclose(b[cols].to_numpy(float), base["blocks"][d][cols].to_numpy(float), rtol=0, atol=1e-9)
    for d, h in october["hours"].groupby("delivery_date"):
        assert len(h) == rb.expected_hours(d)
        cols_h = ["demand_mw", "price_eur_mwh", "eurchf"]
        np.testing.assert_allclose(h[cols_h].to_numpy(float), base["hours"][d][cols_h].to_numpy(float), atol=1e-9)
    fc = october["forecasts"]
    assert len(fc) == 31 * 6 and np.isfinite(fc[["demand_ml_mw", "price_ml_eur_mwh"]].to_numpy(float)).all()


def test_month_result_runs_on_a_stored_month(october, tmp_path, monkeypatch):
    from src.export import export_web as ex
    monkeypatch.setattr(replay, "REPLAY_DIR", tmp_path)
    replay._save("2026-10", october)
    battery = ex.default_battery_settings()
    real = rb.load_data
    ex._month_no_battery.cache_clear()          # keyed by month only: keep the two runs apart
    with replay.context():
        assert rb.load_data is not real
        live = ex._month_result(battery, "2026-10")
    assert rb.load_data is real                                                 # engine restored
    ex._month_no_battery.cache_clear()
    stored = ex._month_result(battery, "2026-10")
    ex._month_no_battery.cache_clear()
    assert live["days"] == stored["days"] == 31
    assert live["baseline_cost_chf"] == pytest.approx(stored["baseline_cost_chf"], abs=1)   # same actuals
    # different forecasts (shipped model vs weekly refits), same order of magnitude
    assert live["battery_value_chf"] == pytest.approx(stored["battery_value_chf"], rel=0.25)
