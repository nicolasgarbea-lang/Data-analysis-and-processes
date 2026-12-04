# How the Swiss grid settles imbalances

A plain-language explainer: what happens when *Limmat Energie AG* (the fictional DSO of this project) buys more or
less energy than its customers use, how Swissgrid prices that, and how the real system differs from the assumption in
our backtest. Checked against Swissgrid's documents in December 2026 (sources at the end).

## 1. The picture: one big scale

Electricity cannot be stored in the wires. At every moment, the power fed into the grid must equal the power taken out,
or the grid becomes unstable. Think of Switzerland as **one big scale** that must stay level every second. **Swissgrid**,
the national grid operator, keeps it level.

Every company that buys or sells electricity has its **own small scale**, called a **balance group**. The day before,
it tells Swissgrid how it will load that small scale: the **schedule**. Afterwards, Swissgrid weighs every small scale.
The part that did not match the schedule is the **imbalance**, and it is settled at the **imbalance price**.

## 2. Who is involved

| Who | Role |
|---|---|
| **Swissgrid** (TSO) | Runs the national high-voltage grid, keeps the big scale level, settles every balance group's imbalance |
| **Balance group** and its manager | An energy account. Every supplier and consumer belongs to one; the manager answers to Swissgrid for it |
| **EPEX SPOT day-ahead auction** | Where the energy for tomorrow is bought: bids close at 11:00 on day D, one price per hour for day D+1 |
| **Limmat Energie AG** (DSO, fictional) | Buys the energy its Zurich customers will use; its forecast decides how much |

## 3. One day, step by step

```mermaid
flowchart LR
  A["Day D, 10:00<br/>forecast tomorrow"] --> B["Before 11:00<br/>bid in the<br/>day-ahead auction"]
  B --> C["After the auction<br/>send the schedule<br/>to Swissgrid"]
  C --> D["Day D+1<br/>customers use power,<br/>meters record it"]
  D --> E["After delivery<br/>schedule vs metered use,<br/>every 15 minutes"]
  E --> F["Monthly bill<br/>imbalance x<br/>imbalance price"]
```

1. **10:00 on day D:** Limmat forecasts tomorrow's demand (what this project's app does).
2. **Before 11:00:** Limmat bids in the day-ahead auction. The auction sets the price of every hour of day D+1.
3. **After the auction:** the balance group sends Swissgrid its schedule ("tomorrow we take this much, every
   quarter-hour"). Small corrections are still possible during the day (intraday).
4. **Day D+1:** customers use the power; meters record what was really used.
5. **After delivery:** Swissgrid compares schedule and metered use for every quarter-hour. The difference is the
   imbalance: **short** = used more than scheduled, **long** = used less than scheduled.
6. **Monthly:** Swissgrid bills (or pays) every balance group for its imbalance energy at the imbalance price.

## 4. Why an imbalance costs money

When the country as a whole is **short** (more is used than everyone scheduled), Swissgrid switches on **standby power
plants at short notice** (balancing reserves: secondary and tertiary control energy, aFRR and mFRR). When the country is
**long**, it asks plants to produce less. Fast reserves are expensive, and the imbalance price passes their cost on to
the balance groups that caused the gap.

## 5. The imbalance price: old and new rule

**Until 31 December 2025: two prices.** A short balance group paid at least the auction price, usually more. A long
balance group was paid at most the auction price, usually less. Every miss cost money, even a miss that helped the
country.

**Since 1 January 2026: one price per quarter-hour,** the same for short and long balance groups:

- **No reserves were needed** in that quarter-hour: the imbalance price is the day-ahead price (Swissix).
- **The country was short:** the price is **high**, set from the prices of the reserve energy Swissgrid activated.
- **The country was long:** the price is **low**, it can even be negative.

Because short and long now pay and receive the **same** price, what matters is the direction of your miss **compared
with the whole country**. Provisional prices are published shortly after delivery; the final quarter-hour prices are
published monthly.

## 6. Example: same miss, different outcome

Limmat misses by 10 MWh in one period. The auction price was 100 EUR/MWh, so buying exactly right would have cost
1,000 EUR for those 10 MWh. The imbalance prices are illustrative.

| Limmat's miss | Country | Imbalance price | Settlement | Compared with buying exactly right |
|---|---|---|---|---|
| 10 MWh **long** (bought too much) | short | 250 EUR/MWh | Limmat **receives** 2,500 EUR | **+1,500 EUR**: its extra energy helped the country |
| 10 MWh **long** | long | 20 EUR/MWh | Limmat **receives** 200 EUR | **−800 EUR**: it added to the surplus |
| 10 MWh **short** (bought too little) | short | 250 EUR/MWh | Limmat **pays** 2,500 EUR | **−1,500 EUR**: it added to the shortage |
| 10 MWh **short** | long | 20 EUR/MWh | Limmat **pays** 200 EUR | **+800 EUR**: it used energy the country had too much of |

Rule of thumb: **missing in the same direction as the country costs money; missing in the opposite direction can pay.**
Nobody resells anything by hand: when you are long, your extra energy flows into the grid and is used by others, and the
settlement pays you the imbalance price for it.

**Can a utility simply aim to be long when it expects a shortage?** No. Nobody knows the country's direction in advance
(it depends on the weather and on everyone else's forecast errors), so it would be a gamble. And the balance group rules
expect every schedule to aim for balance; Swissgrid reports limit and imbalance violations. The safe strategy is the most
accurate forecast possible.

## 7. What this project assumes instead

The main backtest uses a simple fixed rule (`config.yaml`, section `imbalance`, factors 1.2 and 0.8; see also
`docs/assumptions.md`), with p = the actual auction price of the hour, and we additionally benchmark against the
real Swissgrid 2026 imbalance prices (`data/processed/imbalance_ch_hourly.parquet`) in the sensitivity analysis:

| | Real Swissgrid (since 2026) | This project |
|---|---|---|
| Time step | quarter-hour | hour |
| Price comes from | the cost of the reserves Swissgrid used | the auction price ± 20 % |
| Short | pays the one imbalance price | pays p + 0.2·\|p\| |
| Long | receives the same price, can be a gain | receives p − 0.2·\|p\|, always a loss |
| A miss that helps the country | can earn money | never earns |

The project's main backtest rule works like the **old two-price system**: every miss costs a fixed, moderate penalty.
The |p| keeps it a penalty when prices are negative. The 20 % is a round assumption; to test how sensitive the
results are, we run both a **10 %–60 % shortage penalty sweep** and a **settlement with real Swissgrid 2026
imbalance prices (`BG-AEP`)** (`src/data/load_imbalance_ch.py`, `reports/backtest_imbalance_sensitivity.csv`).

### What real Swissgrid 2026 data shows (Jan–Oct 2026)

Downloading Swissgrid's official 15-minute `BG-AEP` prices (7,296 hours, Jan–Oct 2026; 745 hours in October 2026)
and comparing them against the Swiss day-ahead price shows that **30 %–60 % shortage premiums are realistic**:

- **October 2026 (test month):** when the Swiss grid is short (55 % of hours), the real imbalance price sits
  **median +31 %**, **mean +37 %**, **p75 +45 %**, and **p90 +64 %** above the day-ahead price.
- **Jan–Oct 2026 (10 months):** when the grid is short (54 % of hours), the shortage premium is
  **median +39 %**, **mean +68 %**, **p75 +66 %**, and **p90 +128 %**.

### Impact on October 2026 savings (`reports/backtest_imbalance_sensitivity.csv`)

| Scenario | Total saving | From demand forecast | From battery | Baseline penalty | ML penalty |
|---|---:|---:|---:|---:|---:|
| Shortage +10 % (surplus −20 %) | CHF 142,417 | CHF 96,872 | CHF 45,545 | CHF 201,481 | CHF 104,609 |
| Shortage +20 % (default, ±20 %) | CHF 226,499 | CHF 181,033 | CHF 45,466 | CHF 314,816 | CHF 133,782 |
| Shortage +30 % (surplus −20 %) | CHF 310,581 | CHF 265,195 | CHF 45,387 | CHF 428,150 | CHF 162,955 |
| Shortage +60 % (surplus −20 %) | CHF 562,828 | CHF 517,679 | CHF 45,149 | CHF 768,154 | CHF 250,475 |
| Symmetric ±30 % (1.3 / 0.7) | CHF 317,001 | CHF 271,550 | CHF 45,451 | CHF 472,224 | CHF 200,673 |
| Symmetric ±60 % (1.6 / 0.4) | CHF 588,506 | CHF 543,100 | CHF 45,405 | CHF 944,447 | CHF 401,347 |
| **Real Swissgrid 2026 (single-price BG-AEP)** | **CHF 171,348** | **CHF 125,845** | **CHF 45,503** | **CHF 160,034** | **CHF 34,189** |
| Real Swissgrid 2026 (adverse two-price envelope) | CHF 259,121 | CHF 213,564 | CHF 45,557 | CHF 350,308 | CHF 136,744 |

**Key takeaway:**
- Real Swissgrid 15-minute settlement is now the main imbalance result for all 13 backtest months (`reports/backtest_imbalance_real_monthly.csv`, `reports/backtest_imbalance_real_ci.csv`), while fixed ±10 % to ±60 % penalties remain as a sensitivity.
- **Oct to Dec 2025 (old two-price system, `BG-short` / `BG-long`):** CHF 1,223,045 saved (15-min; CHF 1,404,666 hourly).
- **Jan to Oct 2026 (new single-price system, `BG-AEP`):** CHF 2,990,779 saved (CHF 2,314,913 demand + CHF 675,867 battery; 7-day block bootstrap 95 % CI CHF 1,381,694 to CHF 5,584,345).
- **October 2026 test month (15-min `BG-AEP`):** CHF 171,348 saved (CHF 125,845 demand + CHF 45,503 battery; 7-day block bootstrap 95 % CI CHF 52,988 to CHF 325,371).
- **All 13 months combined (Oct 2025 to Oct 2026, 15-min):** CHF 4,213,824 saved (CHF 3,474,493 demand + CHF 739,332 battery; 7-day block bootstrap 95 % CI CHF 2,436,378 to CHF 6,560,755), versus CHF 2,609,178 under the fixed ±20 % assumption.
- Under 2026 single-price settlement, moving from hourly to 15-minute settlement raises every hourly bidder's absolute imbalance bill (+CHF 78,622 in Oct 2026; +CHF 527,632 in Jan to Oct 2026) due to within-hour demand ramps, while leaving the saving vs the hourly baseline unchanged because that ramp term cancels out linearly. Under the non-linear 2025 two-price system, 15-minute settlement lowers the 3-month saving by CHF 181,621.
- The penalty does not change our bids or battery schedule; it only changes how forecast errors are billed afterwards. What remains assumed: a fictional 20 MW / 40 MWh battery, hourly rather than 15-minute auction bids, and no intraday trading.

## 8. Words used

| Word | Meaning |
|---|---|
| TSO | transmission system operator; in Switzerland, Swissgrid |
| DSO | distribution system operator: the city grid and supplier (here, Limmat Energie AG) |
| Balance group | an energy account at Swissgrid; every supplier and consumer belongs to one |
| Schedule | what a balance group announces it will feed in and take out, per quarter-hour |
| Imbalance | metered energy minus scheduled energy; short or long |
| Imbalance price | the price per MWh at which Swissgrid settles an imbalance |
| Balancing reserves (aFRR, mFRR) | standby power Swissgrid switches on or off at short notice to keep the grid level |
| Swissix | the Swiss day-ahead price index |

## Sources

- [Swissgrid: balance group management](https://www.swissgrid.ch/en/home/customers/topics/bgm.html)
- [Swissgrid: General Balance Group Regulations, Appendix 1, V3.2 (single-price system)](https://www.swissgrid.ch/dam/jcr:9a586159-ec81-40c5-8811-d52a02cfbcef/01-Appendix-1-General-BG-Regulations-V3-2-en.pdf)
- [Swissgrid: balancing concept](https://www.swissgrid.ch/dam/swissgrid/customers/topics/balancing-concept-ch-en.pdf)
- [Swissgrid: BGM partner meeting, November 2024 (reserve-based price rule)](https://www.swissgrid.ch/content/dam/swissgrid/customers/topics/bgm/1/241112-BGM-Partner-Meeting.pdf)
- [Swissgrid: active balancing meeting, June 2026](https://www.swissgrid.ch/dam/jcr:185cbf2b-f46d-49ea-a3d8-9ce4efb8e21c/20260601-presentation-active-balancing-meeting-2026-en.pdf)
- [Swissgrid: control energy and system balance](https://www.swissgrid.ch/en/home/operation/grid-data/control-energy-system-balance.html)
- [Orvio: Switzerland's single-price imbalance settlement 2026](https://orvio.ch/insights/swiss-imbalance-settlement-2026/)
