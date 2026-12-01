"""Rolling-window test: does training on the last N years beat training on all history?

For every month from October 2025 to October 2026, both models are refit at the start of the month (only on
rows known then) twice - once on all history since 2019 and once on the rolling window from config.yaml
(`retraining`: demand 3 years, price 2 years) - and score the month. Hyper-parameters are the frozen ones in
models/*_best_params.json for both, so only the training window differs.

Output: reports/window_test.csv (one row per target, window and month) and reports/window_test.md.
Run:    python -m src.models.window_test          (about 10-20 minutes)
"""
from __future__ import annotations

import time

import numpy as np
import pandas as pd
from joblib import Parallel, delayed

from src.config import load_config, path
from src.models import retrain
from src.models.common import load_features, mae

MONTHS = pd.date_range("2025-10-01", "2026-10-01", freq="MS")


def _one(df, target, m0, years):
    mod = retrain.TARGETS[target]
    params = mod.load_params()
    params["seed"] = load_config()["random_seed"]
    m1 = m0 + pd.offsets.MonthEnd(0)
    until = m0 - pd.Timedelta(days=mod.TARGET_LAG_DAYS)
    if years is None:
        tr = df[(df["delivery_date"] <= until) & df[mod.TARGET].notna()]
    else:
        tr = retrain.window_rows(df, until, years, target)
    rows = df[(df["delivery_date"] >= m0) & (df["delivery_date"] <= m1) & df[mod.TARGET].notna()]
    m = mod.fit_best(tr, params, quantiles=False)
    return {"target": target, "window": "all history" if years is None else f"{years:g} years", "month": f"{m0:%Y-%m}",
            "train_rows": len(tr), "train_from": str(tr["delivery_date"].min().date()), "blocks": len(rows),
            "mae": mae(rows[mod.TARGET].to_numpy(float), m.predict(rows))}


def main():
    t0 = time.time()
    df = load_features()
    s = retrain.settings()
    # compare all history with the configured window (3 / 2 years if the config is set to all history)
    win = {t: s[f"{t}_window_years"] or {"demand": 3.0, "price": 2.0}[t] for t in ("demand", "price")}
    jobs = [(t, m0, y) for t in ("demand", "price") for m0 in MONTHS for y in (None, win[t])]
    res = Parallel(n_jobs=4, verbose=5)(delayed(_one)(df, t, m0, y) for t, m0, y in jobs)
    out = pd.DataFrame(res)
    rep = path("reports")
    out.to_csv(rep / "window_test.csv", index=False)

    lines = ["# Rolling-window test", "",
             "Each month from October 2025 to October 2026, both models were refit at the start of the month on the rows "
             "known then, once on **all history since 2019** and once on the **rolling window** (demand "
             f"{win['demand']:g} years, price {win['price']:g} years). Same hyper-parameters for "
             "both, so only the training window differs. Error = mean absolute error per 4-hour block.", ""]
    for t, unit in (("demand", "MW"), ("price", "EUR/MWh")):
        g = out[out["target"] == t].pivot(index="month", columns="window", values="mae")
        w = [c for c in g.columns if c != "all history"][0]
        g["difference"] = g[w] - g["all history"]
        lines += [f"## {t.capitalize()} ({unit})", "", f"| month | all history | {w} | window − all |", "|---|---|---|---|"]
        lines += [f"| {m} | {r['all history']:.2f} | {r[w]:.2f} | {r['difference']:+.2f} |" for m, r in g.iterrows()]
        mean_all, mean_w = g["all history"].mean(), g[w].mean()
        wins = int((g["difference"] < 0).sum())
        lines += [f"| **mean** | **{mean_all:.2f}** | **{mean_w:.2f}** | **{mean_w - mean_all:+.2f}** |", "",
                  f"The {w} window is better in {wins} of {len(g)} months; on average it is "
                  f"{abs(mean_w - mean_all):.2f} {unit} ({abs(mean_w / mean_all - 1):.1%}) "
                  f"{'better' if mean_w < mean_all else 'worse'} than all history.", ""]
    lines += [f"*Run time {time.time() - t0:.0f} s. Script: `src/models/window_test.py`.*"]
    (rep / "window_test.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines).encode("ascii", "replace").decode())   # Windows console safe


if __name__ == "__main__":
    main()
