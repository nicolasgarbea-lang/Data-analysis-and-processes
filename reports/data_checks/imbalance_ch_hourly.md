# Check: imbalance_ch_hourly.parquet (Swissgrid BG-AEP, single-price 2026)

- source: https://www.swissgrid.ch/en/home/customers/topics/bgm/balance-energy.html (10 monthly XML files, EURO-cent/kWh x 10 = EUR/MWh)
- rows: 7296 hourly rows (29184 raw 15-min rows, 0 duplicates removed)
- first / last timestamp_utc: 2025-12-31 23:00:00+00:00 / 2026-10-31 22:00:00+00:00
- missing hours (2026-01-01 to 2026-10-31 local): 0 of 7296
- incomplete hours (<4 quarter-hours): 0
- price range: min -2830.90, max 951.75, mean 132.65 EUR/MWh
- hours with negative imbalance price: 541

## Real Swissgrid spread vs EPEX SPOT day-ahead price

| Period | Hours | Grid short (%) | Short premium median / mean / p75 / p90 | Long discount median / mean / p75 / p90 |
|---|---|---|---|---|
| 2026-01 to 2026-10 | 7296 | 54.2% | +39.4% / +68.3% / +66.4% / +127.8% | -39.6% / -83.7% / -64.8% / -123.6% |
| 2026-10 (test) | 745 | 55.0% | +30.6% / +37.0% / +44.6% / +63.7% | -27.7% / -37.0% / -45.1% / -72.6% |
