"""Tests for real Swissgrid imbalance price loading, real-price settlement, and 10%-60% penalty sensitivity."""
from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from src.backtest import analysis as an
from src.backtest import run_backtest as rb
from src.data.load_imbalance_ch import OUT_FILE as IMB_PARQUET, parse_xml_bytes
from src.export import export_web as ex
from src.optimisation.battery_lp import BatteryParams


SAMPLE_XML = b"""<?xml version="1.0" encoding="ISO-8859-1" ?>
<template><timeSeriesGroup><timeSeriesGroupLink><timeSeries>
  <unit>ct/kWh</unit>
  <timeSeriesData>
    <DATAVALUE><TIME>2026-10-25T02:00:00+02:00</TIME><VALUE>12.50</VALUE></DATAVALUE>
    <DATAVALUE><TIME>2026-10-25T02:15:00+02:00</TIME><VALUE>17.50</VALUE></DATAVALUE>
    <DATAVALUE><TIME>2026-10-25T02:00:00+01:00</TIME><VALUE>-2.00</VALUE></DATAVALUE>
  </timeSeriesData>
</timeSeries></timeSeriesGroupLink></timeSeriesGroup></template>
"""


def test_parse_xml_bytes_converts_units_and_dst():
    df = parse_xml_bytes(SAMPLE_XML)
    assert len(df) == 3
    # 1 ct/kWh = 10 EUR/MWh
    assert np.allclose(df["imbalance_price_eur_mwh"].to_numpy(), [125.0, 175.0, -20.0])
    # Repeated 02:00 local hour on autumn DST day maps to two distinct UTC hours (00:00Z and 01:00Z)
    utc_hours = df["ts_utc"].dt.floor("h").unique()
    assert len(utc_hours) == 2


def test_parse_xml_bytes_rejects_unknown_unit():
    bad = SAMPLE_XML.replace(b"ct/kWh", b"CHF/MWh")
    with pytest.raises(ValueError, match="Unexpected Swissgrid unit"):
        parse_xml_bytes(bad)


def test_settle_hours_real_single_and_envelope():
    hp = pd.DataFrame({
        "demand_bid_mwh": [100.0, 100.0, 100.0, 100.0],
        "charge_bid_mwh": [0.0, 0.0, 0.0, 0.0],
        "charge_limit_eur_mwh": [np.nan, np.nan, np.nan, np.nan],
        "planned_discharge_mwh": [0.0, 0.0, 0.0, 0.0],
    })
    # Hour 0: short 10, grid short (p_imb=160 > p_da=100) -> penalty +600
    # Hour 1: short 10, grid long  (p_imb=40  < p_da=100) -> gain -600 under single-price, 0 under envelope
    # Hour 2: long  10, grid short (p_imb=160 > p_da=100) -> gain -600 under single-price, 0 under envelope
    # Hour 3: long  10, grid long  (p_imb=40  < p_da=100) -> penalty +600
    actual_d = [110.0, 110.0, 90.0, 90.0]
    p_da = [100.0, 100.0, 100.0, 100.0]
    p_imb = [160.0, 40.0, 160.0, 40.0]
    fx = [1.0, 1.0, 1.0, 1.0]
    bat = BatteryParams.from_config()

    st_single, _ = rb.settle_hours(
        hp, actual_d, p_da, fx, bat, bat.soc_start,
        imbalance=rb.ImbalanceParams(mode="real_single"),
        real_imbalance_price_eur_mwh=p_imb,
    )
    assert np.allclose(st_single["imbalance_penalty_eur"].to_numpy(), [600.0, -600.0, -600.0, 600.0])
    assert np.isclose(st_single["imbalance_penalty_eur"].sum(), 0.0)

    st_env, _ = rb.settle_hours(
        hp, actual_d, p_da, fx, bat, bat.soc_start,
        imbalance=rb.ImbalanceParams(mode="real_two_price_envelope"),
        real_imbalance_price_eur_mwh=p_imb,
    )
    assert np.allclose(st_env["imbalance_penalty_eur"].to_numpy(), [600.0, 0.0, 0.0, 600.0])
    assert (st_env["imbalance_penalty_eur"] >= -1e-9).all()


@pytest.mark.skipif(not IMB_PARQUET.exists(), reason="real Swissgrid imbalance parquet not downloaded")
def test_imbalance_penalty_sensitivity_and_export():
    dates = rb.dates_between("2026-10-01", "2026-10-02")
    dec = rb.tuned_decision()
    tab = an.imbalance_penalty_sensitivity(dates, dec, require_ml=True)

    sh = tab[tab["scenario_group"] == "shortage_only"].sort_values("shortage_pct")
    sy = tab[tab["scenario_group"] == "symmetric"].sort_values("shortage_pct")
    real = tab[tab["scenario_group"] == "real_swissgrid"]

    assert list(sh["shortage_pct"]) == [10.0, 20.0, 30.0, 40.0, 50.0, 60.0]
    assert list(sy["shortage_pct"]) == [10.0, 20.0, 30.0, 40.0, 50.0, 60.0]
    assert set(real["mode"]) == {"real_single", "real_two_price_envelope"}
    # Demand forecast saving increases monotonically as shortage penalty rises
    assert np.all(np.diff(sh["demand_forecast_part_chf"].to_numpy()) >= 0)

    bt = ex.build_backtest()
    assert len(bt["imbalance"]) == 6
    assert len(bt["imbalance_shortage"]) == 6
    assert len(bt["imbalance_real"]["scenarios"]) == 2
    assert len(bt["imbalance_real"]["stats"]) >= 1
