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

The real Swissgrid imbalance prices were not collected for this project. The backtest uses a fixed rule instead
(`config.yaml`, section `imbalance`, factors 1.2 and 0.8; see also `docs/assumptions.md`), with p = the actual auction
price of the hour:

| | Real Swissgrid (since 2026) | This project |
|---|---|---|
| Time step | quarter-hour | hour |
| Price comes from | the cost of the reserves Swissgrid used | the auction price ± 20 % |
| Short | pays the one imbalance price | pays p + 0.2·\|p\| |
| Long | receives the same price, can be a gain | receives p − 0.2·\|p\|, always a loss |
| A miss that helps the country | can earn money | never earns |

The project's rule works like the **old two-price system**: every miss costs a fixed, moderate penalty. The |p| keeps it
a penalty when prices are negative. The 20 % is a round assumption, not taken from Swissgrid; that is why the report
also tests 10 % and 50 %.

**Why it matters.** Avoided imbalance penalty explains about 80 % of the simulated October saving (CHF 181,033 of
CHF 226,499). With ±10 % instead of ±20 %, the whole October saving would be CHF 135,998. Under the real rule, the cost of
a miss depends on the country's direction: on a surprise cold day everyone is short at the same time, the price spikes,
and being short too costs far more than 20 %; on other days a miss can even pay. A better forecast still means smaller
misses and less exposure, but the exact francs in the report are a simulation.

**Next step to make it real:** download Swissgrid's published quarter-hour imbalance prices and settle the backtest
with them.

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
