"""Write web/public/how_it_works.html: the method, the two models, the results and the limits.

The app itself stays short for the people who use it every day. Everything about how it works
lives in this one standalone page, built from the same exported data files as the app:

    python web/scripts/build_how_it_works.py      (after python -m src.export.export_web)
"""
from __future__ import annotations

import html
import json
from pathlib import Path

WEB = Path(__file__).resolve().parents[1]
DATA = WEB / "public" / "data"
OUT = WEB / "public" / "how_it_works.html"


def load(name: str):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def e(s) -> str:
    return html.escape(str(s))


def chf(v: float) -> str:
    return f"CHF {round(v):,}"


def table(head: list[str], rows: list[list], right: set[int] = frozenset()) -> str:
    th = "".join(f'<th class="{"r" if i in right else ""}">{e(h)}</th>' for i, h in enumerate(head))
    body = "".join(
        "<tr>" + "".join(f'<td class="{"r" if i in right else ""}">{c}</td>' for i, c in enumerate(r)) + "</tr>" for r in rows
    )
    return f'<div class="scroll"><table><thead><tr>{th}</tr></thead><tbody>{body}</tbody></table></div>'


def bars(rows: list[tuple[str, float]], unit: str) -> str:
    top = max(v for _, v in rows) or 1
    out = []
    for label, v in rows:
        out.append(
            f'<div class="bar"><span>{e(label)}</span><i style="--w:{100 * v / top:.1f}%"></i><b>{v:.1f}{unit}</b></div>'
        )
    return '<div class="bars">' + "".join(out) + "</div>"


def model_section(m: dict, title: str) -> str:
    ladder = [
        [e(r["name"]), f"{r['val_mae']:.2f}", f"<b>{r['test_mae']:.2f}</b>" if r["model"] == "best" else f"{r['test_mae']:.2f}",
         f"{r['test_pct']:.2f} %"]
        for r in m["ladder"]
    ]
    groups = [(g["group"], g["value"]) for g in m["groups"] if g["value"] >= 0.1][:7]
    feats = [(f["label"], f["value"]) for f in m["importance"][:8]]
    return f"""
<section>
  <h2>{e(title)}</h2>
  <p>{e(m["best_description"])}</p>
  <h3>Models we compared (average miss per 4-hour block, {e(m["unit"])})</h3>
  {table(["Model", "September (choice)", "October (test)", m["pct_metric"]], ladder, right={1, 2, 3})}
  <p class="note">The model is chosen on September 2026 and then tested once on October 2026, a month no model or rule had seen.</p>
  <div class="two">
    <div><h3>Groups of inputs, share of the model's decisions</h3>{bars(groups, " %")}</div>
    <div><h3>Top single inputs</h3>{bars(feats, " %")}</div>
  </div>
</section>"""


def build() -> str:
    meta = load("meta.json")
    method = load("method.json")
    models = load("models.json")
    bt = load("backtest.json")
    test = next(s for s in bt["splits"] if s["split"] == "test")
    d = test["decomposition"]
    ci = test.get("ci") or {}
    company = meta["company"]
    shortage = round((meta["imbalance"]["shortage_price_factor"] - 1) * 100)
    battery = meta["battery"]

    sens_shortage = [
        [
            f"+{round(r['shortage_pct'])} % shortage (−{round((1 - r['surplus_factor']) * 100)} % surplus)",
            chf(r["total_saving_chf"]),
            chf(r["demand_part_chf"]),
            chf(r["battery_part_chf"]),
        ]
        for r in bt.get("imbalance_shortage", [])
    ]
    real_block = bt.get("imbalance_real") or {}
    for r in real_block.get("scenarios", []):
        sens_shortage.append([
            f"<b>{e(r['label'])}</b>" if r["mode"] == "real_single" else e(r["label"]),
            f"<b>{chf(r['total_saving_chf'])}</b>" if r["mode"] == "real_single" else chf(r["total_saving_chf"]),
            chf(r["demand_part_chf"]),
            chf(r["battery_part_chf"]),
        ])
    sens_sym = [
        [f"±{round((r['shortage_factor'] - 1) * 100)} %", chf(r["total_saving_chf"]), chf(r["demand_part_chf"]), chf(r["battery_part_chf"])]
        for r in bt["imbalance"]
    ]
    sens = sens_shortage if sens_shortage else sens_sym
    oct_stat = next((s for s in real_block.get("stats", []) if "2026-10" in s["period"]), None)
    yr_stat = next((s for s in real_block.get("stats", []) if "2026-01" in s["period"]), None)
    real_note = ""
    if oct_stat:
        real_note = (
            f" Real Swissgrid 2026 imbalance prices (BG-AEP) show that when the Swiss grid is short "
            f"({oct_stat['share_grid_short_pct']:.0f} % of October hours), the shortage premium is "
            f"median +{oct_stat['short_premium_median_pct']:.0f} %, mean +{oct_stat['short_premium_mean_pct']:.0f} %, "
            f"and 90th percentile +{oct_stat['short_premium_p90_pct']:.0f} %"
        )
        if yr_stat:
            real_note += f" (Jan–Oct 2026: median +{yr_stat['short_premium_median_pct']:.0f} %, mean +{yr_stat['short_premium_mean_pct']:.0f} %)"
        real_note += (
            ". Under Swissgrid's 2026 single-price rule, misses that help the grid earn money while misses in the "
            "same direction as the grid pay those spikes, putting the net real-data saving between the fixed ±10 % and ±20 % assumptions."
        )
    strategies = [
        [e(s["name"]), e(s["note"]), chf(s["saving_vs_baseline_chf"])] for s in test["strategies"]
    ]
    sources = [[e(s["input"]), e(s["source"]), e(s["step"]), e(s["note"])] for s in method["sources"]]
    rules = [[e(r["input"]), e(r["known"])] for r in method["time_rules"]]
    limits = "".join(f"<div class='limit'><h3>{e(l['title'])}</h3><p>{e(l['text'])}</p></div>" for l in method["limitations"])
    reviews = [[e(r["phase"]), e(r["finding"]), e(r["decision"])] for r in method["reviews"]]

    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>How it works</title>
<style>
:root {{ --bg:#f5f6f8; --card:#fff; --line:#e3e6eb; --soft:#f9fafb; --ink:#111827; --ink2:#4b5563; --ink3:#6b7280; --acc:#1f5fd6; --bar:#1f5fd6; --good:#15803d; }}
* {{ box-sizing:border-box; }}
body {{ margin:0; background:var(--bg); color:var(--ink); font:14px/1.6 "Segoe UI", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Roboto, Arial, sans-serif; -webkit-font-smoothing:antialiased; }}
main {{ max-width:1040px; margin:0 auto; padding:32px 20px 64px; }}
a {{ color:var(--acc); }}
.top {{ display:flex; justify-content:space-between; align-items:center; gap:12px; color:var(--ink3); font-size:13px; }}
h1 {{ font-size:28px; line-height:1.2; margin:8px 0 10px; font-weight:600; letter-spacing:-.01em; }}
h2 {{ font-size:18px; margin:0 0 8px; font-weight:600; }}
h3 {{ font-size:14px; margin:20px 0 8px; font-weight:600; }}
p {{ color:var(--ink2); max-width:75ch; margin:0 0 10px; }}
section {{ background:var(--card); border:1px solid var(--line); border-radius:8px; box-shadow:0 1px 2px rgba(16,24,40,.05); padding:20px 24px; margin-top:16px; }}
.lead {{ font-size:15px; }}
.steps {{ display:grid; grid-template-columns:repeat(auto-fit,minmax(200px,1fr)); border:1px solid var(--line); border-radius:8px; overflow:hidden; margin:8px 0 12px; }}
.steps div {{ padding:12px 16px; border-left:1px solid var(--line); }}
.steps div:first-child {{ border-left:0; }}
.steps b {{ display:block; font-size:15px; }}
.steps p {{ margin:4px 0 0; font-size:13px; }}
.kpis {{ display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); border:1px solid var(--line); border-radius:8px; margin:12px 0; background:var(--soft); }}
.kpis div {{ padding:12px 16px; border-left:1px solid var(--line); }}
.kpis div:first-child {{ border-left:0; }}
.kpis b {{ display:block; font-size:20px; font-weight:600; font-variant-numeric:tabular-nums; }}
.kpis div:first-child b {{ color:var(--good); }}
.kpis span {{ color:var(--ink3); font-size:13px; }}
.scroll {{ overflow-x:auto; }}
table {{ width:100%; border-collapse:collapse; font-size:13px; }}
th, td {{ text-align:left; padding:8px 12px; border-bottom:1px solid #eef0f3; vertical-align:top; }}
th {{ color:var(--ink3); font-weight:500; background:var(--soft); border-bottom-color:var(--line); }}
.r {{ text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }}
.note {{ font-size:13px; color:var(--ink3); }}
.two {{ display:grid; grid-template-columns:repeat(auto-fit,minmax(300px,1fr)); gap:24px; }}
.bars {{ display:grid; gap:8px; }}
.bar {{ display:grid; grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) 56px; gap:10px; align-items:center; font-size:13px; color:var(--ink2); }}
.bar i {{ height:8px; border-radius:2px; background:var(--bar); width:var(--w); }}
.bar b {{ text-align:right; font-variant-numeric:tabular-nums; color:var(--ink); font-weight:600; }}
.limits {{ display:grid; grid-template-columns:repeat(auto-fit,minmax(280px,1fr)); gap:4px 28px; }}
.limit h3 {{ margin:14px 0 4px; }}
.limit p {{ font-size:13px; margin:0; }}
details summary {{ cursor:pointer; color:var(--acc); font-weight:500; margin-top:8px; }}
footer {{ margin-top:24px; color:var(--ink3); font-size:13px; }}
</style>
</head>
<body>
<main>
<div class="top"><span>{e(company)} · Day-ahead planner</span><a href="./">Back to the app</a></div>
<h1>How it works</h1>
<p class="lead">{e(company)} is a fictional distribution system operator (DSO) that must supply the city of Zurich. Every morning it buys
tomorrow's electricity at the Swiss day-ahead auction without knowing tomorrow's demand or price. Two forecasts and a battery plan help it decide.
The demand is the real grid load of Zurich (ewz); the prices are the real Swiss day-ahead prices.</p>

<section>
  <h2>One day, step by step</h2>
  <div class="steps">
    <div><b>{e(meta["forecast_time_local"])}</b><p>The demand model forecasts how much energy Zurich will use (MW) and the price model forecasts the auction price (EUR/MWh), for the six 4-hour blocks of tomorrow.</p></div>
    <div><b>Before {e(meta["gate_closure_local"])}</b><p>An optimiser plans the {int(battery["power_mw"])} MW / {int(battery["capacity_mwh"])} MWh battery hour by hour and writes the bids.</p></div>
    <div><b>{e(meta["gate_closure_local"])}</b><p>The auction closes. The city's energy is bid at any price (duty to supply); battery charging only below a price limit.</p></div>
    <div><b>Tomorrow</b><p>Energy is delivered. Buying too much or too little is settled at a penalty of {shortage} % of the price (our assumption).</p></div>
  </div>
  <p class="note">Demand and price are two different forecasts: demand says <b>how much</b> the DSO must buy, price says <b>what it will cost</b> and when storing pays off.</p>
</section>

{model_section(models["demand"], "The demand model: how much Zurich will need")}
{model_section(models["price"], "The price model: what the energy will cost")}

<section>
  <h2>Did it work? October 2026, the test month</h2>
  <p>Every day of October was planned the morning before and settled with the real prices and demand. The comparison is a DSO without any model:
  buy what the city used a week ago, and leave the battery off.</p>
  <div class="kpis">
    <div><b>{chf(d["total_saving_chf"])}</b><span>saved in October</span></div>
    <div><b>{chf(d["demand_forecast_part_chf"])}</b><span>from the better demand forecast (fewer penalties)</span></div>
    <div><b>{chf(d["battery_part_chf"])}</b><span>from the battery (buy cheap, use when expensive)</span></div>
    <div><b>{d["pct_ceiling_captured_total"]:.0f} %</b><span>of what knowing the future would have saved</span></div>
  </div>
  {f'<p class="note">31 days is short: with a 7-day block bootstrap, anything from {chf(ci["block_low"])} to {chf(ci["block_high"])} is plausible (95 %).</p>' if ci else ''}
  <h3>Sensitivity to the shortage penalty (10 %–60 %) &amp; real Swissgrid 2026 prices</h3>
  {table(["Penalty scenario", "Total saving", "From demand forecast", "From battery"], sens, right={1, 2, 3})}
  <p class="note">The demand part scales linearly with the penalty; the battery part does not depend on it.{e(real_note)}</p>
  {f'<details><summary>Symmetric penalty sensitivity (±10 % to ±60 %)</summary>{table(["Symmetric penalty", "Total saving", "From demand forecast", "From battery"], sens_sym, right={1, 2, 3})}</details>' if sens_shortage else ''}
  <h3>All strategies compared</h3>
  {table(["Strategy", "What it means", "Saving vs baseline"], strategies, right={2})}
</section>

<section>
  <h2>What the forecast may use</h2>
  <p>Only what is published by {e(meta["forecast_time_local"])} the day before. An automated test checks that no input leaks from the future.</p>
  {table(["Input", "Latest value allowed"], rules)}
  <h3>Where the data comes from</h3>
  {table(["Input", "Source", "Step", "Coverage and licence"], sources)}
</section>

<section>
  <h2>Monthly learning</h2>
  <p>When a month is over and its data is published, both models are refit with that month added. A new model replaces the current one only if it is
  not clearly worse on the month that just ended (tested without seeing that month). The app starts this update after a data reload when one is due.</p>
</section>

<section>
  <h2>Limits, in plain words</h2>
  <div class="limits">{limits}</div>
</section>

<section>
  <h2>Independent reviews</h2>
  <p>{len(method["reviews"])} findings from reviews during the project, and what we did about each.</p>
  <details><summary>Show all findings</summary>{table(["Phase", "Finding", "What we did"], reviews)}</details>
</section>

<footer>A university project (HSG, Business Analytics and Data Science Applications, 2026). {e(company)} and its battery are fictional; every result is a simulation.
<a href="./">Back to the app</a></footer>
</main>
</body>
</html>
"""


if __name__ == "__main__":
    OUT.write_text(build(), encoding="utf-8")
    print(f"wrote {OUT}")
