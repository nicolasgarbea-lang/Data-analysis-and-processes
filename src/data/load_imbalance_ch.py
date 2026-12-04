"""Swiss real imbalance energy prices from Swissgrid (2025 two-price and 2026 single-price).

Source: https://www.swissgrid.ch/en/home/customers/topics/bgm/balance-energy.html
* Until 31 Dec 2025 (2025 zip archive): two-price system with separate 15-minute prices
  for short balance groups (``BG-short``) and long balance groups (``BG-long``), in
  EURO-cent / kWh (1 ct/kWh = 10 EUR/MWh).
* Since 1 Jan 2026 (monthly XML files): single-price system (``BG-AEP``), in
  EURO-cent / kWh (1 ct/kWh = 10 EUR/MWh) with explicit ISO-8601 offsets (+01:00 / +02:00).

Outputs:
* ``data/processed/imbalance_ch_hourly.parquet``      (2026 hourly BG-AEP, unchanged schema)
* ``data/processed/imbalance_ch_15min.parquet``       (2026 15-min BG-AEP)
* ``data/processed/imbalance_ch_2025_hourly.parquet`` (2025 hourly BG-short / BG-long)
* ``data/processed/imbalance_ch_2025_15min.parquet``  (2025 15-min BG-short / BG-long)

Run:  .venv/bin/python -m src.data.load_imbalance_ch [--skip-download] [--force]
"""
from __future__ import annotations

import argparse
import re
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd

from src.config import path

PAGE_URL = "https://www.swissgrid.ch/en/home/customers/topics/bgm/balance-energy.html"
XML_PATTERN = re.compile(
    r"https://www\.swissgrid\.ch/dam/[^\"]+/swissgrid-prices-for-imbalance-energy-26\d{4}-26\d{4}\.xml"
)
ZIP_2025_PATTERN = re.compile(
    r"https://www\.swissgrid\.ch/dam/[^\"]+/balance-energy-2025\.zip"
)
RAW_DIR = path("raw") / "swissgrid_imbalance"
OUT_FILE = path("processed") / "imbalance_ch_hourly.parquet"
OUT_15MIN_FILE = path("processed") / "imbalance_ch_15min.parquet"
OUT_2025_HOURLY_FILE = path("processed") / "imbalance_ch_2025_hourly.parquet"
OUT_2025_15MIN_FILE = path("processed") / "imbalance_ch_2025_15min.parquet"
CHECK_FILE = path("reports") / "data_checks" / "imbalance_ch_hourly.md"
CHECK_2025_FILE = path("reports") / "data_checks" / "imbalance_ch_2025.md"
PRICE_CH_FILE = path("processed") / "price_ch_hourly.parquet"
START_2025_UTC = pd.Timestamp("2025-01-01", tz="Europe/Zurich").tz_convert("UTC")
START_UTC = pd.Timestamp("2026-01-01", tz="Europe/Zurich").tz_convert("UTC")
END_UTC_EXCL = pd.Timestamp("2026-11-01", tz="Europe/Zurich").tz_convert("UTC")


def discover_xml_urls(page_url: str = PAGE_URL) -> list[str]:
    """Fetch Swissgrid's balance-energy page and return all 2026 monthly XML URLs."""
    req = urllib.request.Request(page_url, headers={"User-Agent": "LimmatEnergieResearch/1.0"})
    html = urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "ignore")
    urls = sorted(set(XML_PATTERN.findall(html)), key=lambda u: u.rsplit("/", 1)[-1])
    if not urls:
        raise RuntimeError(f"No 2026 Swissgrid imbalance XML links found on {page_url}")
    return urls


def download(force: bool = False, skip_download: bool = False) -> list[Path]:
    """Download 2026 monthly XML files into data/raw/swissgrid_imbalance/."""
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    if skip_download:
        files = sorted(RAW_DIR.glob("swissgrid-prices-for-imbalance-energy-26*.xml"))
        if not files:
            raise FileNotFoundError(f"No cached XML files in {RAW_DIR}; run without --skip-download")
        return files

    urls = discover_xml_urls()
    files: list[Path] = []
    for url in urls:
        fname = url.rsplit("/", 1)[-1]
        dest = RAW_DIR / fname
        if dest.exists() and not force:
            print(f"imbalance CH {fname}: cache")
        else:
            print(f"imbalance CH {fname}: download")
            req = urllib.request.Request(url, headers={"User-Agent": "LimmatEnergieResearch/1.0"})
            dest.write_bytes(urllib.request.urlopen(req, timeout=30).read())
        files.append(dest)
    return sorted(files)


def parse_xml_bytes(raw: bytes) -> pd.DataFrame:
    """Parse one Swissgrid imbalance XML file into 15-minute rows (ts_utc, imbalance_price_eur_mwh)."""
    root = ET.fromstring(raw)
    unit_el = root.find(".//unit")
    unit = (unit_el.text or "").strip() if unit_el is not None else "ct/kWh"
    if unit.lower() != "ct/kwh":
        raise ValueError(f"Unexpected Swissgrid unit {unit!r}; expected 'ct/kWh' (EURO-cent/kWh)")
    rows = []
    for dv in root.findall(".//DATAVALUE"):
        t_el, v_el = dv.find("TIME"), dv.find("VALUE")
        if t_el is None or v_el is None or not t_el.text or not v_el.text:
            continue
        # 1 EURO-cent / kWh = 10 EUR / MWh
        rows.append((t_el.text.strip(), float(v_el.text.strip()) * 10.0))
    df = pd.DataFrame(rows, columns=["time_local_iso", "imbalance_price_eur_mwh"])
    df["ts_utc"] = pd.to_datetime(df["time_local_iso"], utc=True)
    return df[["ts_utc", "imbalance_price_eur_mwh"]]


def to_15min_and_hourly(files: list[Path]) -> tuple[pd.DataFrame, pd.DataFrame, dict]:
    """Combine 2026 monthly XML files into complete 15-minute and hourly UTC tables."""
    frames = [parse_xml_bytes(f.read_bytes()) for f in files]
    q15 = pd.concat(frames, ignore_index=True)
    n_raw = len(q15)
    q15 = q15.drop_duplicates("ts_utc").sort_values("ts_utc").reset_index(drop=True)
    info = {
        "files": len(files),
        "raw_15min_rows": n_raw,
        "overlap_rows_removed": n_raw - len(q15),
        "null_prices_raw": int(q15["imbalance_price_eur_mwh"].isna().sum()),
    }

    q15_grid = pd.date_range(START_UTC, q15["ts_utc"].max(), freq="15min")
    df_15 = q15.set_index("ts_utc").reindex(q15_grid)
    df_15.index.name = "timestamp_utc"
    df_15 = df_15.reset_index()

    q15["timestamp_utc"] = q15["ts_utc"].dt.floor("h")
    hourly = q15.groupby("timestamp_utc").agg(
        imbalance_price_eur_mwh=("imbalance_price_eur_mwh", "mean"),
        imbalance_min_eur_mwh=("imbalance_price_eur_mwh", "min"),
        imbalance_max_eur_mwh=("imbalance_price_eur_mwh", "max"),
        n_values=("imbalance_price_eur_mwh", "count"),
    )

    grid = pd.date_range(START_UTC, hourly.index.max(), freq="h")
    hourly = hourly.reindex(grid)
    hourly.index.name = "timestamp_utc"
    hourly["n_values"] = hourly["n_values"].fillna(0).astype(int)
    hourly = hourly.reset_index()
    hourly = hourly[hourly["timestamp_utc"] >= START_UTC].reset_index(drop=True)

    info["incomplete_hours"] = int(((hourly["n_values"] < 4) & (hourly["n_values"] > 0)).sum())
    return df_15, hourly, info


def to_hourly(files: list[Path]) -> tuple[pd.DataFrame, dict]:
    """Combine monthly XML files into a complete hourly UTC table."""
    _, hourly, info = to_15min_and_hourly(files)
    return hourly, info


def download_2025_zip(force: bool = False, skip_download: bool = False) -> Path:
    """Download Swissgrid's 2025 balance-energy archive zip into data/raw/swissgrid_imbalance/."""
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    dest = RAW_DIR / "balance-energy-2025.zip"
    if skip_download:
        if not dest.exists():
            raise FileNotFoundError(f"Cached 2025 archive not found at {dest}; run without --skip-download")
        return dest
    if dest.exists() and not force:
        print("imbalance CH 2025 zip: cache")
        return dest
    req = urllib.request.Request(PAGE_URL, headers={"User-Agent": "LimmatEnergieResearch/1.0"})
    html = urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "ignore")
    m = ZIP_2025_PATTERN.search(html)
    if not m:
        raise RuntimeError(f"No 2025 balance-energy zip link found on {PAGE_URL}")
    print("imbalance CH 2025 zip: download")
    req2 = urllib.request.Request(m.group(0), headers={"User-Agent": "LimmatEnergieResearch/1.0"})
    dest.write_bytes(urllib.request.urlopen(req2, timeout=60).read())
    return dest


def parse_2025_xml_bytes(raw: bytes) -> pd.DataFrame:
    """Parse one 2025 Swissgrid XML file into 15-minute rows with BG-short and BG-long (EUR/MWh)."""
    root = ET.fromstring(raw)
    series_map: dict[str, pd.Series] = {}
    for ts in root.findall(".//timeSeries"):
        title = (ts.findtext("Report_TS_Titel_en") or "").strip()
        if title not in ("BG-short", "BG-long"):
            continue
        unit = (ts.findtext("unit") or "ct/kWh").strip()
        if unit.lower() != "ct/kwh":
            raise ValueError(f"Unexpected Swissgrid 2025 unit {unit!r} for {title!r}; expected 'ct/kWh'")
        times, vals = [], []
        for dv in ts.findall(".//DATAVALUE"):
            t_txt, v_txt = dv.findtext("TIME"), dv.findtext("VALUE")
            if t_txt and v_txt:
                times.append(t_txt.strip())
                vals.append(float(v_txt.strip()) * 10.0)  # 1 EURO-cent/kWh = 10 EUR/MWh
        idx = pd.to_datetime(times, utc=True)
        series_map[title] = pd.Series(vals, index=idx, name=title)
    if "BG-short" not in series_map or "BG-long" not in series_map:
        raise ValueError(f"2025 XML missing BG-short or BG-long; found {sorted(series_map)}")
    df = pd.DataFrame({
        "short_price_eur_mwh": series_map["BG-short"],
        "long_price_eur_mwh": series_map["BG-long"],
    })
    df.index.name = "ts_utc"
    return df.reset_index()


def load_2025_tables(zip_path: Path) -> tuple[pd.DataFrame, pd.DataFrame, dict]:
    """Read all 2025 XML files from the archive into 15-minute and hourly UTC tables."""
    frames = []
    with zipfile.ZipFile(zip_path) as zf:
        xml_names = sorted(n for n in zf.namelist() if n.endswith(".xml"))
        for name in xml_names:
            frames.append(parse_2025_xml_bytes(zf.read(name)))
    q15 = pd.concat(frames, ignore_index=True)
    n_raw = len(q15)
    q15 = q15.drop_duplicates("ts_utc").sort_values("ts_utc").reset_index(drop=True)
    info = {
        "files": len(xml_names),
        "raw_15min_rows": n_raw,
        "overlap_rows_removed": n_raw - len(q15),
        "short_lt_long_rows": int((q15["short_price_eur_mwh"] < q15["long_price_eur_mwh"] - 1e-9).sum()),
    }

    q15_grid = pd.date_range(START_2025_UTC, START_UTC - pd.Timedelta(minutes=15), freq="15min")
    df_15 = q15.set_index("ts_utc").reindex(q15_grid)
    df_15.index.name = "timestamp_utc"
    df_15 = df_15.reset_index()

    q15["timestamp_utc"] = q15["ts_utc"].dt.floor("h")
    hourly = q15.groupby("timestamp_utc").agg(
        short_price_eur_mwh=("short_price_eur_mwh", "mean"),
        long_price_eur_mwh=("long_price_eur_mwh", "mean"),
        n_values=("short_price_eur_mwh", "count"),
    )
    h_grid = pd.date_range(START_2025_UTC, START_UTC - pd.Timedelta(hours=1), freq="h")
    hourly = hourly.reindex(h_grid)
    hourly.index.name = "timestamp_utc"
    hourly["n_values"] = hourly["n_values"].fillna(0).astype(int)
    hourly = hourly.reset_index()
    info["incomplete_hours"] = int(((hourly["n_values"] < 4) & (hourly["n_values"] > 0)).sum())
    return df_15, hourly, info


def write_check_2025(df_15: pd.DataFrame, hourly: pd.DataFrame, info: dict) -> None:
    CHECK_2025_FILE.parent.mkdir(parents=True, exist_ok=True)
    oct_dec = df_15[df_15["timestamp_utc"] >= pd.Timestamp("2025-10-01", tz="Europe/Zurich").tz_convert("UTC")]
    lines = [
        "# Check: imbalance_ch_2025 (Swissgrid 2025 two-price BG-short / BG-long)",
        "",
        f"- source: {PAGE_URL} (balance-energy-2025.zip, {info['files']} monthly XML files, EURO-cent/kWh x 10 = EUR/MWh)",
        f"- 15-min rows: {len(df_15)} (missing in 2025: {int(df_15['short_price_eur_mwh'].isna().sum())}; missing in Oct-Dec 2025: {int(oct_dec['short_price_eur_mwh'].isna().sum())})",
        f"- hourly rows: {len(hourly)} (incomplete hours <4 quarters: {info['incomplete_hours']})",
        f"- rows with BG-short < BG-long: {info['short_lt_long_rows']}",
        f"- Oct-Dec 2025 mean BG-short: {oct_dec['short_price_eur_mwh'].mean():.2f} EUR/MWh, mean BG-long: {oct_dec['long_price_eur_mwh'].mean():.2f} EUR/MWh",
        "",
    ]
    CHECK_2025_FILE.write_text("\n".join(lines), encoding="utf-8")


def compute_spread_stats(imb: pd.DataFrame, da: pd.DataFrame) -> pd.DataFrame:
    """Empirical spread of real Swissgrid imbalance prices relative to Swiss day-ahead prices.

    Returns one row per period (Jan-Oct 2026, Oct 2026 test month) with median/mean/p75/p90
    percentage spreads when the grid is short (p_imb > p_da) and when the grid is long (p_imb < p_da).
    Percentage spreads are computed on hours with |p_da| >= 10 EUR/MWh to avoid near-zero division.
    """
    m = imb.merge(da[["timestamp_utc", "price_eur_mwh"]], on="timestamp_utc", how="inner")
    m = m.dropna(subset=["imbalance_price_eur_mwh", "price_eur_mwh"]).copy()
    local = m["timestamp_utc"].dt.tz_convert("Europe/Zurich")
    m["delivery_date"] = local.dt.date

    rows = []
    periods = [
        ("2026-01 to 2026-10", m[(m["timestamp_utc"] >= START_UTC) & (m["timestamp_utc"] < END_UTC_EXCL)]),
        ("2026-10 (test)", m[m["delivery_date"].astype(str).str.startswith("2026-10")]),
    ]
    for label, sub in periods:
        if len(sub) == 0:
            continue
        diff = sub["imbalance_price_eur_mwh"] - sub["price_eur_mwh"]
        ok = sub["price_eur_mwh"].abs() >= 10.0
        rel_pct = (diff[ok] / sub.loc[ok, "price_eur_mwh"].abs()) * 100.0
        short_pct = rel_pct[rel_pct > 0]
        long_pct = -rel_pct[rel_pct < 0]  # positive magnitude of discount
        abs_pct = rel_pct.abs()
        rows.append({
            "period": label,
            "hours": int(len(sub)),
            "hours_da_ge_10": int(ok.sum()),
            "da_mean_eur_mwh": float(sub["price_eur_mwh"].mean()),
            "imb_mean_eur_mwh": float(sub["imbalance_price_eur_mwh"].mean()),
            "share_grid_short_pct": float((diff > 0).mean() * 100.0),
            "share_grid_long_pct": float((diff < 0).mean() * 100.0),
            "abs_spread_median_eur_mwh": float(diff.abs().median()),
            "abs_spread_mean_eur_mwh": float(diff.abs().mean()),
            "abs_spread_p90_eur_mwh": float(diff.abs().quantile(0.90)),
            "abs_rel_median_pct": float(abs_pct.median()),
            "abs_rel_mean_pct": float(abs_pct.mean()),
            "abs_rel_p75_pct": float(abs_pct.quantile(0.75)),
            "abs_rel_p90_pct": float(abs_pct.quantile(0.90)),
            "short_premium_median_pct": float(short_pct.median()) if len(short_pct) else np.nan,
            "short_premium_mean_pct": float(short_pct.mean()) if len(short_pct) else np.nan,
            "short_premium_p75_pct": float(short_pct.quantile(0.75)) if len(short_pct) else np.nan,
            "short_premium_p90_pct": float(short_pct.quantile(0.90)) if len(short_pct) else np.nan,
            "long_discount_median_pct": float(long_pct.median()) if len(long_pct) else np.nan,
            "long_discount_mean_pct": float(long_pct.mean()) if len(long_pct) else np.nan,
            "long_discount_p75_pct": float(long_pct.quantile(0.75)) if len(long_pct) else np.nan,
            "long_discount_p90_pct": float(long_pct.quantile(0.90)) if len(long_pct) else np.nan,
        })
    return pd.DataFrame(rows)


def write_check(df: pd.DataFrame, info: dict) -> None:
    CHECK_FILE.parent.mkdir(parents=True, exist_ok=True)
    p = df["imbalance_price_eur_mwh"]
    in_period = df[(df["timestamp_utc"] >= START_UTC) & (df["timestamp_utc"] < END_UTC_EXCL)]
    lines = [
        "# Check: imbalance_ch_hourly.parquet (Swissgrid BG-AEP, single-price 2026)",
        "",
        f"- source: {PAGE_URL} ({info['files']} monthly XML files, EURO-cent/kWh x 10 = EUR/MWh)",
        f"- rows: {len(df)} hourly rows ({info['raw_15min_rows']} raw 15-min rows, {info['overlap_rows_removed']} duplicates removed)",
        f"- first / last timestamp_utc: {df['timestamp_utc'].min()} / {df['timestamp_utc'].max()}",
        f"- missing hours (2026-01-01 to 2026-10-31 local): {int(in_period['imbalance_price_eur_mwh'].isna().sum())} of {len(in_period)}",
        f"- incomplete hours (<4 quarter-hours): {info['incomplete_hours']}",
        f"- price range: min {p.min():.2f}, max {p.max():.2f}, mean {p.mean():.2f} EUR/MWh",
        f"- hours with negative imbalance price: {int((p < 0).sum())}",
        "",
    ]
    if PRICE_CH_FILE.exists():
        da = pd.read_parquet(PRICE_CH_FILE)
        stats = compute_spread_stats(df, da)
        lines += [
            "## Real Swissgrid spread vs EPEX SPOT day-ahead price",
            "",
            "| Period | Hours | Grid short (%) | Short premium median / mean / p75 / p90 | Long discount median / mean / p75 / p90 |",
            "|---|---|---|---|---|",
        ]
        for r in stats.itertuples():
            lines.append(
                f"| {r.period} | {r.hours} | {r.share_grid_short_pct:.1f}% "
                f"| +{r.short_premium_median_pct:.1f}% / +{r.short_premium_mean_pct:.1f}% / +{r.short_premium_p75_pct:.1f}% / +{r.short_premium_p90_pct:.1f}% "
                f"| -{r.long_discount_median_pct:.1f}% / -{r.long_discount_mean_pct:.1f}% / -{r.long_discount_p75_pct:.1f}% / -{r.long_discount_p90_pct:.1f}% |"
            )
        lines.append("")
    CHECK_FILE.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    ap = argparse.ArgumentParser(description="Download and process Swissgrid 2025 & 2026 imbalance prices.")
    ap.add_argument("--skip-download", action="store_true", help="use cached XML/zip files only")
    ap.add_argument("--force", action="store_true", help="re-download cached XML/zip files")
    args = ap.parse_args()

    files = download(force=args.force, skip_download=args.skip_download)
    df_15, hourly, info = to_15min_and_hourly(files)
    OUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    hourly.to_parquet(OUT_FILE, index=False)
    df_15.to_parquet(OUT_15MIN_FILE, index=False)
    write_check(hourly, info)
    print(f"Wrote {OUT_FILE} ({len(hourly)} rows), {OUT_15MIN_FILE} ({len(df_15)} rows) and {CHECK_FILE}")

    zip_2025 = download_2025_zip(force=args.force, skip_download=args.skip_download)
    df_2025_15, df_2025_h, info_2025 = load_2025_tables(zip_2025)
    df_2025_15.to_parquet(OUT_2025_15MIN_FILE, index=False)
    df_2025_h.to_parquet(OUT_2025_HOURLY_FILE, index=False)
    write_check_2025(df_2025_15, df_2025_h, info_2025)
    print(f"Wrote {OUT_2025_HOURLY_FILE} ({len(df_2025_h)} rows), {OUT_2025_15MIN_FILE} ({len(df_2025_15)} rows) and {CHECK_2025_FILE}")


if __name__ == "__main__":
    main()
