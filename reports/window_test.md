# Rolling-window test

Each month from October 2025 to October 2026, both models were refit at the start of the month on the rows known then, once on **all history since 2019** and once on the **rolling window** (demand 3 years, price 2 years). Same hyper-parameters for both, so only the training window differs. Error = mean absolute error per 4-hour block.

## Demand (MW)

| month | all history | 3 years | window − all |
|---|---|---|---|
| 2025-10 | 4.30 | 4.32 | +0.01 |
| 2025-11 | 4.32 | 4.51 | +0.18 |
| 2025-12 | 5.62 | 6.50 | +0.88 |
| 2026-01 | 5.75 | 6.72 | +0.97 |
| 2026-02 | 4.25 | 4.32 | +0.06 |
| 2026-03 | 4.40 | 4.25 | -0.15 |
| 2026-04 | 4.79 | 4.68 | -0.10 |
| 2026-05 | 4.45 | 4.62 | +0.17 |
| 2026-06 | 4.03 | 4.35 | +0.32 |
| 2026-07 | 4.42 | 4.79 | +0.37 |
| 2026-08 | 4.72 | 5.03 | +0.31 |
| 2026-09 | 3.24 | 3.77 | +0.53 |
| 2026-10 | 3.34 | 3.72 | +0.38 |
| **mean** | **4.43** | **4.74** | **+0.30** |

The 3 years window is better in 2 of 13 months; on average it is 0.30 MW (6.9%) worse than all history.

## Price (EUR/MWh)

| month | all history | 2 years | window − all |
|---|---|---|---|
| 2025-10 | 5.42 | 4.89 | -0.53 |
| 2025-11 | 7.17 | 7.60 | +0.44 |
| 2025-12 | 6.50 | 7.21 | +0.71 |
| 2026-01 | 6.85 | 6.59 | -0.26 |
| 2026-02 | 4.31 | 4.93 | +0.62 |
| 2026-03 | 10.34 | 10.19 | -0.15 |
| 2026-04 | 16.88 | 17.17 | +0.30 |
| 2026-05 | 15.98 | 15.29 | -0.69 |
| 2026-06 | 12.17 | 12.60 | +0.44 |
| 2026-07 | 11.55 | 12.79 | +1.23 |
| 2026-08 | 11.16 | 11.05 | -0.11 |
| 2026-09 | 13.67 | 14.75 | +1.08 |
| 2026-10 | 12.35 | 20.06 | +7.71 |
| **mean** | **10.33** | **11.16** | **+0.83** |

The 2 years window is better in 5 of 13 months; on average it is 0.83 EUR/MWh (8.0%) worse than all history.

*Run time 624 s. Script: `src/models/window_test.py`.*
