"""Tests for real Swissgrid imbalance price loading, real-price settlement, and 10%-60% penalty sensitivity."""
from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from src.backtest import analysis as an
from src.backtest import run_backtest as rb
from src.data.load_imbalance_ch import OUT_FILE as IMB_PARQUET, parse_2025_xml_bytes, parse_xml_bytes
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


SAMPLE_2025_XML = b"""<?xml version="1.0" encoding="ISO-8859-1" ?>
<template><timeSeriesGroup><timeSeriesGroupLink>
  <timeSeries>
    <Report_TS_Titel_en>BG-long</Report_TS_Titel_en>
    <unit>ct/kWh</unit>
    <timeSeriesData>
      <DATAVALUE><TIME>2025-10-01T00:00:00+02:00</TIME><VALUE>2.50</VALUE></DATAVALUE>
      <DATAVALUE><TIME>2025-10-01T00:15:00+02:00</TIME><VALUE>-1.00</VALUE></DATAVALUE>
    </timeSeriesData>
  </timeSeries>
  <timeSeries>
    <Report_TS_Titel_en>BG-short</Report_TS_Titel_en>
    <unit>ct/kWh</unit>
    <timeSeriesData>
      <DATAVALUE><TIME>2025-10-01T00:00:00+02:00</TIME><VALUE>18.00</VALUE></DATAVALUE>
      <DATAVALUE><TIME>2025-10-01T00:15:00+02:00</TIME><VALUE>22.00</VALUE></DATAVALUE>
    </timeSeriesData>
  </timeSeries>
</timeSeriesGroupLink></timeSeriesGroup></template>
"""


def test_parse_2025_xml_bytes():
    df = parse_2025_xml_bytes(SAMPLE_2025_XML)
    assert len(df) == 2
    assert np.allclose(df["short_price_eur_mwh"].to_numpy(), [180.0, 220.0])
    assert np.allclose(df["long_price_eur_mwh"].to_numpy(), [25.0, -10.0])


def test_real_two_price_charges_short_and_long_separately():
    hp = pd.DataFrame({
        "demand_bid_mwh": [100.0, 100.0],
        "charge_bid_mwh": [0.0, 0.0],
        "charge_limit_eur_mwh": [np.nan, np.nan],
        "planned_discharge_mwh": [0.0, 0.0],
    })
    # Hour 0: short 10 MWh -> pays BG-short (200 EUR/MWh) -> extra penalty = 10 * (200 - 100) = 1000
    # Hour 1: long 10 MWh  -> receives BG-long (30 EUR/MWh) -> extra penalty = 10 * (100 - 30) = 700
    bat = BatteryParams.from_config()
    st, _ = rb.settle_hours(
        hp, [110.0, 90.0], [100.0, 100.0], [1.0, 1.0], bat, bat.soc_start,
        imbalance=rb.ImbalanceParams(mode="real_two_price"),
        real_short_price_eur_mwh=[200.0, 220.0],
        real_long_price_eur_mwh=[20.0, 30.0],
    )
    assert np.allclose(st["imbalance_cost_eur"].to_numpy(), [2000.0, -300.0])
    assert np.allclose(st["imbalance_penalty_eur"].to_numpy(), [1000.0, 700.0])


def test_quarter_hour_equals_hourly_when_demand_is_flat():
    hp = pd.DataFrame({
        "demand_bid_mwh": [100.0, 100.0],
        "charge_bid_mwh": [0.0, 0.0],
        "charge_limit_eur_mwh": [np.nan, np.nan],
        "planned_discharge_mwh": [0.0, 0.0],
    })
    actual_h = np.array([112.0, 88.0])
    d15_flat = np.repeat(actual_h / 4.0, 4)
    p_da = np.array([100.0, 90.0])
    fx = np.array([0.95, 0.95])
    bat = BatteryParams.from_config()

    # Single-price: 15-min prices vary inside the hour, hourly uses their mean
    p_imb_15 = np.array([80.0, 120.0, 160.0, 200.0, 40.0, 60.0, 100.0, 120.0])
    p_imb_h = p_imb_15.reshape(2, 4).mean(axis=1)
    st_h, _ = rb.settle_hours(
        hp, actual_h, p_da, fx, bat, bat.soc_start,
        imbalance=rb.ImbalanceParams(mode="real_single", resolution="hourly"),
        real_imbalance_price_eur_mwh=p_imb_h,
    )
    st_15, _ = rb.settle_hours(
        hp, actual_h, p_da, fx, bat, bat.soc_start,
        imbalance=rb.ImbalanceParams(mode="real_single", resolution="15min"),
        real_imbalance_price_eur_mwh=p_imb_15,
        actual_demand_15min_mwh=d15_flat,
    )
    assert np.allclose(st_15["total_cost_chf"].to_numpy(), st_h["total_cost_chf"].to_numpy())
    assert np.allclose(st_15["imbalance_penalty_eur"].to_numpy(), st_h["imbalance_penalty_eur"].to_numpy())

    # Two-price: 15-min short/long prices vary inside the hour, hourly uses their means
    ps_15 = np.array([150.0, 170.0, 190.0, 210.0, 140.0, 160.0, 180.0, 200.0])
    pl_15 = np.array([10.0, 20.0, 30.0, 40.0, -10.0, 0.0, 10.0, 20.0])
    st2_h, _ = rb.settle_hours(
        hp, actual_h, p_da, fx, bat, bat.soc_start,
        imbalance=rb.ImbalanceParams(mode="real_two_price", resolution="hourly"),
        real_short_price_eur_mwh=ps_15.reshape(2, 4).mean(axis=1),
        real_long_price_eur_mwh=pl_15.reshape(2, 4).mean(axis=1),
    )
    st2_15, _ = rb.settle_hours(
        hp, actual_h, p_da, fx, bat, bat.soc_start,
        imbalance=rb.ImbalanceParams(mode="real_two_price", resolution="15min"),
        real_short_price_eur_mwh=ps_15,
        real_long_price_eur_mwh=pl_15,
        actual_demand_15min_mwh=d15_flat,
    )
    assert np.allclose(st2_15["total_cost_chf"].to_numpy(), st2_h["total_cost_chf"].to_numpy())
    assert np.allclose(st2_15["imbalance_penalty_eur"].to_numpy(), st2_h["imbalance_penalty_eur"].to_numpy())


def test_missing_real_prices_raise_error():
    hp = pd.DataFrame({
        "demand_bid_mwh": [100.0, 100.0],
        "charge_bid_mwh": [0.0, 0.0],
        "charge_limit_eur_mwh": [np.nan, np.nan],
        "planned_discharge_mwh": [0.0, 0.0],
    })
    bat = BatteryParams.from_config()

    with pytest.raises(ValueError, match="requires real_imbalance_price_eur_mwh"):
        rb.settle_hours(hp, [100.0, 100.0], [100.0, 100.0], [1.0, 1.0], bat, bat.soc_start,
                        imbalance=rb.ImbalanceParams(mode="real_single"))

    with pytest.raises(ValueError, match="missing or non-finite"):
        rb.settle_hours(hp, [100.0, 100.0], [100.0, 100.0], [1.0, 1.0], bat, bat.soc_start,
                        imbalance=rb.ImbalanceParams(mode="real_single"),
                        real_imbalance_price_eur_mwh=[120.0, np.nan])

    with pytest.raises(ValueError, match="missing or non-finite"):
        rb.settle_hours(hp, [100.0, 100.0], [100.0, 100.0], [1.0, 1.0], bat, bat.soc_start,
                        imbalance=rb.ImbalanceParams(mode="real_two_price"),
                        real_short_price_eur_mwh=[180.0, np.nan],
                        real_long_price_eur_mwh=[20.0, 20.0])

    # Date before 2025 has no real Swissgrid prices in our files
    if IMB_PARQUET.exists():
        with pytest.raises(ValueError, match="missing"):
            rb.plan_day("2024-06-01", strategy="baseline_naive_no_battery",
                        imbalance=rb.ImbalanceParams(mode="real_auto"))
