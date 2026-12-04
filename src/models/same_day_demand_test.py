"""Controlled experiment: does same-day morning demand (D 00:00-09:00) improve the demand model?

Compares the frozen demand model (`models/demand_best_params.json`) without vs with
`fs.DEMAND_SAME_DAY_FEATURES` under the exact same settings and protocol:
* val     = September 2026 (trained on delivery_date <= 2026-08-31)
* test    = October 2026   (trained on delivery_date <= 2026-09-30)
* rolling = Oct 2025 to Aug 2026 (11 months, refit at the start of each month on <= start - 2d)

Writes:
* reports/same_day_demand_test.csv
* reports/same_day_demand_test.md

Run: .venv/bin/python -m src.models.same_day_demand_test
"""
from __future__ import annotations

import copy
import time

import numpy as np
import pandas as pd

from src.config import load_config, path
from src.features import feature_sets as fs
from src.models import demand as dm
from src.models.common import dm_test, load_features, mae, mape, rmse, split_frame

BLOCK_LABELS = [f"{a:02d}-{b:02d}" for a, b in load_config()["blocks"]]


def _predict_splits(df: pd.DataFrame, params: dict, cfg: dict) -> pd.DataFrame:
    """Run val, test and 11-month rolling predictions for one demand config."""
    p = load_config()["periods"]
    parts = []

    # 1. val (Sep 2026): trained on <= train_end (2026-08-31)
    tr_val = df[df["delivery_date"] <= pd.Timestamp(p["train_end"])]
    val_rows = split_frame(df, "val")
    m_val = dm.fit_best(tr_val, params, cfg=cfg, quantiles=False)
    parts.append(pd.DataFrame({
        "delivery_date": val_rows["delivery_date"].to_numpy(),
        "block": val_rows["block"].to_numpy(),
        "split": "val",
        "y_true": val_rows[dm.TARGET].to_numpy(),
        "pred": m_val.predict(val_rows),
    }))

    # 2. test (Oct 2026): trained on <= val_end (2026-09-30)
    tr_test = df[df["delivery_date"] <= pd.Timestamp(p["val_end"])]
    test_rows = split_frame(df, "test")
    m_test = dm.fit_best(tr_test, params, cfg=cfg, quantiles=False)
    parts.append(pd.DataFrame({
        "delivery_date": test_rows["delivery_date"].to_numpy(),
        "block": test_rows["block"].to_numpy(),
        "split": "test",
        "y_true": test_rows[dm.TARGET].to_numpy(),
        "pred": m_test.predict(test_rows),
    }))

    # 3. rolling (11 months: 2025-10-01 to 2026-08-31)
    start = p.get("rolling_start", "2025-10-01")
    end = p["train_end"]
    for m0 in pd.date_range(start, end, freq="MS"):
        m1 = min(m0 + pd.offsets.MonthEnd(0), pd.Timestamp(end))
        tr = df[df["delivery_date"] <= m0 - pd.Timedelta(days=dm.TARGET_LAG_DAYS)]
        rows = df[(df["delivery_date"] >= m0) & (df["delivery_date"] <= m1)]
        m = dm.fit_best(tr, params, cfg=cfg, quantiles=False)
        parts.append(pd.DataFrame({
            "delivery_date": rows["delivery_date"].to_numpy(),
            "block": rows["block"].to_numpy(),
            "split": "rolling",
            "y_true": rows[dm.TARGET].to_numpy(),
            "pred": m.predict(rows),
        }))

    return pd.concat(parts, ignore_index=True)


def run_experiment() -> tuple[pd.DataFrame, pd.DataFrame]:
    t0 = time.time()
    df = load_features()
    params = dm.load_params()

    cfg_base = copy.deepcopy(params["best"])
    cfg_base["extra_features"] = [c for c in cfg_base.get("extra_features", []) if c not in fs.DEMAND_SAME_DAY_FEATURES]

    cfg_same = copy.deepcopy(cfg_base)
    cfg_same["extra_features"] = list(dict.fromkeys(cfg_base.get("extra_features", []) + fs.DEMAND_SAME_DAY_FEATURES))

    print("Running baseline (current demand model, end of D-1 cutoff) ...")
    p_base = _predict_splits(df, params, cfg_base).rename(columns={"pred": "pred_current"})
    print(f"  done in {time.time() - t0:.1f}s")

    t1 = time.time()
    print("Running candidate (+ same-day D 00:00-09:00 demand features) ...")
    p_same = _predict_splits(df, params, cfg_same).rename(columns={"pred": "pred_same_day"})
    print(f"  done in {time.time() - t1:.1f}s")

    merged = p_base.merge(p_same[["delivery_date", "block", "split", "pred_same_day"]],
                          on=["delivery_date", "block", "split"], how="inner")

    rows = []
    for split in ("val", "test", "rolling"):
        g = merged[merged["split"] == split]
        dm_res = dm_test(g["y_true"], g["pred_same_day"], g["pred_current"], g["delivery_date"])
        mae_cur = mae(g["y_true"], g["pred_current"])
        mae_new = mae(g["y_true"], g["pred_same_day"])
        rows.append({
            "split": split,
            "block": "all",
            "n_rows": int(len(g)),
            "mae_current_mw": mae_cur,
            "mae_same_day_mw": mae_new,
            "mae_diff_mw": mae_new - mae_cur,
            "mae_diff_pct": 100.0 * (mae_new - mae_cur) / mae_cur,
            "rmse_current_mw": rmse(g["y_true"], g["pred_current"]),
            "rmse_same_day_mw": rmse(g["y_true"], g["pred_same_day"]),
            "mape_current_pct": mape(g["y_true"], g["pred_current"]),
            "mape_same_day_pct": mape(g["y_true"], g["pred_same_day"]),
            "dm_stat": dm_res["dm_stat"],
            "dm_p_value": dm_res["p_value"],
        })
        for b in range(6):
            gb = g[g["block"] == b]
            b_cur = mae(gb["y_true"], gb["pred_current"])
            b_new = mae(gb["y_true"], gb["pred_same_day"])
            rows.append({
                "split": split,
                "block": BLOCK_LABELS[b],
                "n_rows": int(len(gb)),
                "mae_current_mw": b_cur,
                "mae_same_day_mw": b_new,
                "mae_diff_mw": b_new - b_cur,
                "mae_diff_pct": 100.0 * (b_new - b_cur) / b_cur,
                "rmse_current_mw": rmse(gb["y_true"], gb["pred_current"]),
                "rmse_same_day_mw": rmse(gb["y_true"], gb["pred_same_day"]),
                "mape_current_pct": mape(gb["y_true"], gb["pred_current"]),
                "mape_same_day_pct": mape(gb["y_true"], gb["pred_same_day"]),
                "dm_stat": np.nan,
                "dm_p_value": np.nan,
            })

    res_df = pd.DataFrame(rows)
    out_csv = path("reports") / "same_day_demand_test.csv"
    res_df.to_csv(out_csv, index=False)

    # Decision rule: lower error on September AND October with significant DM test (p < 0.05)
    ov = res_df[res_df["block"] == "all"].set_index("split")
    val_better = ov.loc["val", "mae_diff_mw"] < 0
    test_better = ov.loc["test", "mae_diff_mw"] < 0
    dm_sig_val = ov.loc["val", "dm_p_value"] < 0.05
    dm_sig_test = ov.loc["test", "dm_p_value"] < 0.05
    keep = bool(val_better and test_better and (dm_sig_val or dm_sig_test))

    _write_md(path("reports") / "same_day_demand_test.md", res_df, keep)
    print(f"Wrote {out_csv} and reports/same_day_demand_test.md (keep={keep})")
    return res_df, merged


def _write_md(out_path, res_df: pd.DataFrame, keep: bool) -> None:
    ov = res_df[res_df["block"] == "all"].set_index("split")
    decision_str = "KEEP same-day demand features" if keep else "DO NOT KEEP same-day demand features (keep current end-of-D-1 model)"
    L = [
        "# Same-day morning demand feature test (D 00:00-09:00)",
        "",
        "Generated by `.venv/bin/python -m src.models.same_day_demand_test`. "
        "Tests whether adding five features from day D morning demand (cutoff = issue time - 1 h = D 09:00 local, "
        "assuming the DSO reads its own meters in near real time) improves the frozen demand model.",
        "",
        "Features tested: `demand_d_block_0` (D 00-04), `demand_d_block_1` (D 04-08), `demand_d_morning_mean_mw` "
        "(D 00:00-09:00), `demand_d_morning_ratio_7d` (D vs D-7), `demand_d_morning_ratio_1d` (D vs D-1).",
        "",
        f"**Decision:** {decision_str}.",
        "",
        "## Overall MAE and Diebold-Mariano test (same-day vs current model)",
        "",
        "| Split | Rows | Current MAE (MW) | + Same-day MAE (MW) | Diff (MW) | Diff (%) | DM stat | DM p-value |",
        "|---|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for sp in ("val", "test", "rolling"):
        r = ov.loc[sp]
        L.append(
            f"| {sp} | {int(r['n_rows'])} | {r['mae_current_mw']:.3f} | {r['mae_same_day_mw']:.3f} "
            f"| {r['mae_diff_mw']:+.3f} | {r['mae_diff_pct']:+.2f}% | {r['dm_stat']:+.2f} | {r['dm_p_value']:.4f} |"
        )
    L += ["", "## MAE by 4-hour block (MW)", ""]
    for sp, title in [("val", "September 2026 (val)"), ("test", "October 2026 (test)"), ("rolling", "Rolling 11 months (Oct 2025 to Aug 2026)")]:
        sub = res_df[(res_df["split"] == sp) & (res_df["block"] != "all")]
        L += [
            f"### {title}",
            "",
            "| Block | Current MAE (MW) | + Same-day MAE (MW) | Diff (MW) |",
            "|---|---:|---:|---:|",
        ]
        for _, r in sub.iterrows():
            L.append(f"| {r['block']} | {r['mae_current_mw']:.3f} | {r['mae_same_day_mw']:.3f} | {r['mae_diff_mw']:+.3f} |")
        L.append("")
    out_path.write_text("\n".join(L) + "\n", encoding="utf-8")


if __name__ == "__main__":
    res, _ = run_experiment()
    print("\n=== Overall ===")
    print(res[res["block"] == "all"][["split", "mae_current_mw", "mae_same_day_mw", "mae_diff_mw", "dm_stat", "dm_p_value"]].to_string(index=False))
