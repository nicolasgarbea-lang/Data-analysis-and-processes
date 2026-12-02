import { useEffect, useState } from "react";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { useQueries } from "@tanstack/react-query";
import { runMonth, useApiHealth, useCustomPlan, useDay, useMeta, useMonths } from "../data/api";
import type { BatterySettings, DayPlan, MonthResult } from "../data/types";
import { ChartLegend, LineChart, StackedColumns } from "../charts/Charts";
import { DayRail } from "../charts/DayRail";
import { BatteryControls, parkFrom, parkSettings, type BatteryPark } from "../ui/BatteryCard";
import { DayPicker, defaultDate } from "../ui/DayPicker";
import { ErrorLine, Kpis, Loading, Offline, PageHead, Panel, Segmented } from "../ui/Kit";
import { chf, dec1, int } from "../lib/format";

const route = getRouteApi("/battery");

type Compare = "add" | "none";
const LAST12 = "last12";

const monthLabel = (key: string, style: "long" | "short" = "long") =>
  new Date(`${key}-01T00:00:00`).toLocaleDateString("en-GB", { month: style, year: style === "long" ? "numeric" : "2-digit" });
const kchf = (v: number) => (Math.abs(v) >= 1e6 ? `${dec1(v / 1e6)}M` : Math.abs(v) >= 1e3 ? `${int(v / 1e3)}k` : int(v));

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Today's battery plus the new one, run as one bigger battery with the new one's settings. */
function combined(today: BatterySettings, added: BatterySettings): BatterySettings {
  return { ...added, power_mw: today.power_mw + added.power_mw, capacity_mwh: today.capacity_mwh + added.capacity_mwh };
}

interface Run {
  months: string[];
  candidate: BatterySettings; // the battery the DSO would run after investing
  reference: BatterySettings | null; // what it runs today (null = nothing)
}

export function Invest() {
  const meta = useMeta();
  const health = useApiHealth();
  const online = health.data === true;
  const monthsQ = useMonths(online);

  const [park, setPark] = useState<BatteryPark | null>(null);
  useEffect(() => {
    if (meta.data && !park) setPark(parkFrom(meta.data.battery));
  }, [meta.data, park]);
  const [compare, setCompare] = useState<Compare>("add");
  const [period, setPeriod] = useState<string>(LAST12);
  const [costKwh, setCostKwh] = useState(300);
  const [life, setLife] = useState(15);
  const [upkeep, setUpkeep] = useState(1.5);
  const [run, setRun] = useState<Run | null>(null);

  const allMonths = monthsQ.data?.months ?? [];
  const today = meta.data?.battery;
  const added = park ? parkSettings(park) : null;
  const candidate = today && added ? (compare === "add" ? combined(today, added) : added) : null;
  const periodMonths = period === LAST12 ? allMonths.slice(-12) : [period];

  const results = useQueries({
    queries: (run ? run.months.flatMap((m) => [run.candidate, ...(run.reference ? [run.reference] : [])].map((b) => ({ m, b }))) : []).map(({ m, b }) => ({
      queryKey: ["month", m, b],
      queryFn: () => runMonth(b, m),
      staleTime: Infinity,
      retry: false,
    })),
  });

  const perMonth = monthRows(run, results.map((r) => r.data));
  if (health.isLoading || !meta.data || !park || !added || !candidate || !today) return <Loading />;
  if (!online) return <Offline />;

  const calculate = () => setRun({ months: periodMonths, candidate, reference: compare === "add" ? today : null });
  const stale = !!run && JSON.stringify(run) !== JSON.stringify({ months: periodMonths, candidate, reference: compare === "add" ? today : null });
  const done = results.filter((r) => r.data).length;
  const failed = results.find((r) => r.isError);
  const ready = !!run && results.length > 0 && done === results.length;

  const investment = added.capacity_mwh * 1000 * costKwh;
  const upkeepYear = (investment * upkeep) / 100;
  const periodSaving = perMonth.reduce((a, m) => a + m.extra, 0);
  const yearly = perMonth.length ? (periodSaving / perMonth.length) * 12 : 0;
  const net = yearly - upkeepYear;
  const payback = net > 0 ? investment / net : null;
  const lifetime = net * life - investment;

  return (
    <>
      <PageHead title="Battery investment" subtitle="Replay a new battery on past months to see what it saves and when it pays back." />

      <div className="layout">
        <aside className="panel settings">
          <h2>New battery</h2>
          <BatteryControls park={park} onChange={setPark} standard={today} idPrefix="inv" />

          <h2>Compare with</h2>
          <Segmented
            label="Compare with"
            value={compare}
            onChange={setCompare}
            options={[
              { value: "add", label: `Add to today’s ${int(today.capacity_mwh)} MWh` },
              { value: "none", label: "No battery" },
            ]}
          />

          <h2>Investment</h2>
          <div className="field-row three">
            <label className="field">
              <span>CHF / kWh</span>
              <input type="number" min={0} step={10} value={costKwh} onChange={(e) => setCostKwh(Math.max(0, Number(e.target.value)))} />
            </label>
            <label className="field">
              <span>Lifetime, y</span>
              <input type="number" min={1} max={40} step={1} value={life} onChange={(e) => setLife(Math.min(40, Math.max(1, Number(e.target.value))))} />
            </label>
            <label className="field">
              <span>Upkeep, %/y</span>
              <input type="number" min={0} max={20} step={0.5} value={upkeep} onChange={(e) => setUpkeep(Math.max(0, Number(e.target.value)))} />
            </label>
          </div>

          <h2>Period</h2>
          <label className="field">
            <span className="sr-only">Period</span>
            <select value={period} onChange={(e) => setPeriod(e.target.value)} disabled={!allMonths.length}>
              <option value={LAST12}>Last 12 months{allMonths.length >= 12 ? ` (${monthLabel(allMonths[allMonths.length - 12], "short")} – ${monthLabel(allMonths[allMonths.length - 1], "short")})` : ""}</option>
              {[...allMonths].reverse().map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>
          </label>

          <div className="settings-actions">
            <button type="button" className="btn primary" onClick={calculate} disabled={!allMonths.length || (!!run && !ready && !failed)}>
              {run && !ready && !failed ? `Calculating ${done}/${results.length}` : "Calculate"}
            </button>
          </div>
        </aside>

        <div className="stack">
          {!run && (
            <Panel className="empty">
              <p>
                Set the battery and costs, then press <b>Calculate</b>.
              </p>
            </Panel>
          )}
          {failed && <ErrorLine>Could not run: {(failed.error as Error).message}</ErrorLine>}
          {run && !ready && !failed && (
            <Panel>
              <Loading>
                Replaying {run.months.length} month{run.months.length > 1 ? "s" : ""}… {done}/{results.length}
              </Loading>
              <div className="progress">
                <i style={{ width: `${(100 * done) / Math.max(results.length, 1)}%` }} />
              </div>
            </Panel>
          )}
          {ready && (
            <div className="stack" style={{ opacity: stale ? 0.55 : 1 }}>
              <Kpis
                items={[
                  { label: "Extra saving per year", value: chf(yearly), sub: run!.months.length === 12 ? "12 months replayed" : `${monthLabel(run!.months[0])} × 12`, tone: yearly >= 0 ? "good" : "bad" },
                  { label: "Investment", value: chf(investment), sub: `${int(added.capacity_mwh)} MWh × CHF ${int(costKwh)}/kWh` },
                  { label: "Break-even", value: payback == null ? "Never" : `${dec1(payback)} years`, tone: payback != null && payback <= life ? "good" : "bad", sub: `lifetime ${life} years` },
                  { label: `Net gain over ${life} years`, value: chf(lifetime), tone: lifetime >= 0 ? "good" : "bad" },
                ]}
              />
              <div className="grid-2">
                <Panel title="Cash over the battery’s life">
                  <CashChart investment={investment} net={net} life={life} />
                </Panel>
                <Panel title={run!.months.length > 1 ? "Extra saving per month" : "This month"}>
                  {run!.months.length > 1 ? (
                    <StackedColumns
                      labels={perMonth.map((m) => monthLabel(m.month, "short"))}
                      parts={[{ key: "extra", name: "Extra saving", color: "var(--saving)", values: perMonth.map((m) => m.extra) }]}
                      yFormat={kchf}
                      xTickEvery={2}
                      height={240}
                      ariaLabel="Extra saving of the new battery, month by month"
                    />
                  ) : (
                    <Kpis
                      items={[
                        { label: "Extra saving", value: chf(periodSaving), tone: "good" },
                        { label: "Battery cycles", value: dec1(perMonth[0]?.cycles) },
                        { label: "Of the best possible", value: perMonth[0] ? `${int(perMonth[0].captured)} %` : "–" },
                      ]}
                    />
                  )}
                </Panel>
              </div>
              {stale && <p className="warn-line">Settings changed. Press Calculate to update.</p>}
            </div>
          )}
        </div>
      </div>

      <ReplayDay battery={candidate} />
    </>
  );
}

/** Per month: extra saving = value with the investment minus value without it. */
function monthRows(run: Run | null, data: (MonthResult | undefined)[]) {
  if (!run || data.length === 0 || data.some((d) => !d)) return [];
  const per = run.reference ? 2 : 1;
  return run.months.map((month, i) => {
    const cand = data[i * per]!;
    const ref = run.reference ? data[i * per + 1]!.battery_value_chf : 0;
    return {
      month,
      extra: cand.battery_value_chf - ref,
      cycles: cand.cycles,
      captured: cand.ceiling_battery_value_chf ? (100 * cand.battery_value_chf) / cand.ceiling_battery_value_chf : 0,
    };
  });
}

function CashChart({ investment, net, life }: { investment: number; net: number; life: number }) {
  const years = Array.from({ length: life + 1 }, (_, t) => t);
  const values = years.map((t) => -investment + net * t);
  return (
    <LineChart
      labels={years.map((t) => `Year ${t}`)}
      series={[{ key: "cash", name: "Cumulative cash", values, color: "var(--saving)", width: 2.75 }]}
      yFormat={kchf}
      zero
      directLabels={false}
      marker
      height={240}
      ariaLabel="Cumulative cash of the investment, year by year"
      xTicks={years.filter((t) => t % Math.max(1, Math.ceil(life / 6)) === 0 || t === life)}
      xTickFormat={(_, i) => `${i}y`}
    />
  );
}

// ---------- replay a past day ----------

function ReplayDay({ battery }: { battery: BatterySettings }) {
  const meta = useMeta();
  const search = route.useSearch();
  const navigate = useNavigate();
  const date = search.date ?? (meta.data ? defaultDate(meta.data) : undefined);
  const settled = useDebounced(battery, 300);
  const custom = useCustomPlan(date, settled, true);
  const base = useDay(date);
  const plan = custom.data ?? base.data;
  if (!meta.data || !date) return null;

  return (
    <section className="replay">
      <PageHead title="Replay a past day" subtitle="The forecast made the morning before, against what really happened.">
        <DayPicker meta={meta.data} date={date} onChange={(d) => navigate({ to: "/battery", search: { date: d }, resetScroll: false })} />
      </PageHead>
      {custom.isError && <ErrorLine>This battery cannot be planned: {(custom.error as Error).message}</ErrorLine>}
      {plan && <ReplayBody plan={plan} fetching={custom.isFetching} />}
    </section>
  );
}

function ReplayBody({ plan, fetching }: { plan: DayPlan; fetching: boolean }) {
  const hours = plan.hours;
  const labels = hours.map((h) => h.hour);
  const missD = hours.reduce((a, h) => a + Math.abs(h.demand_fc_mw - h.demand_actual_mw), 0) / hours.length;
  const priced = hours.filter((h) => h.price_fc != null);
  const missP = priced.reduce((a, h) => a + Math.abs((h.price_fc as number) - h.price_actual), 0) / Math.max(priced.length, 1);
  const ticks = labels.map((_, i) => i).filter((i) => i % 4 === 0);
  return (
    <div className="stack" style={{ opacity: fetching ? 0.55 : 1, transition: "opacity .2s" }}>
      <Kpis
        items={[
          { label: "Battery saved that day", value: chf(plan.summary.realised_battery_saving_chf), tone: plan.summary.realised_battery_saving_chf >= 0 ? "good" : "bad" },
          { label: "Demand forecast miss", value: `${int(missD)} MW`, sub: "average per hour" },
          { label: "Price forecast miss", value: `${dec1(missP)} €/MWh`, sub: "average per hour" },
        ]}
      />
      <div className="grid-2">
        <Panel title="Zurich demand, MW">
          <LineChart
            labels={labels}
            series={[
              { key: "a", name: "Actual", values: hours.map((h) => h.demand_actual_mw), color: "var(--ink-2)", width: 1.5 },
              { key: "f", name: "Forecast", values: hours.map((h) => h.demand_fc_mw), color: "var(--demand)", width: 2.75 },
            ]}
            xTicks={ticks}
            directLabels={false}
            height={220}
            ariaLabel="Hourly demand forecast against actual demand"
          />
          <ChartLegend
            items={[
              { name: "Actual", color: "var(--ink-2)", kind: "thin" },
              { name: "Forecast", color: "var(--demand)" },
            ]}
          />
        </Panel>
        <Panel title="Day-ahead price, EUR/MWh">
          <LineChart
            labels={labels}
            series={[
              { key: "a", name: "Actual", values: hours.map((h) => h.price_actual), color: "var(--ink-2)", width: 1.5 },
              { key: "f", name: "Forecast", values: hours.map((h) => h.price_fc), color: "var(--price)", width: 2.75 },
            ]}
            xTicks={ticks}
            directLabels={false}
            height={220}
            ariaLabel="Hourly price forecast against actual price"
          />
          <ChartLegend
            items={[
              { name: "Actual", color: "var(--ink-2)", kind: "thin" },
              { name: "Forecast", color: "var(--price)" },
            ]}
          />
        </Panel>
      </div>
      <Panel title={`Battery, ${int(plan.battery.power_mw)} MW / ${int(plan.battery.capacity_mwh)} MWh`}>
        <div className="rail-wrap">
          <DayRail plan={plan} showActual />
        </div>
        <ChartLegend
          items={[
            { name: "Stored", color: "var(--charge)", kind: "fill" },
            { name: "Used", color: "var(--use)", kind: "fill" },
            { name: "Price forecast", color: "var(--price)" },
            { name: "Actual price", color: "var(--ink)", kind: "thin" },
          ]}
        />
      </Panel>
    </div>
  );
}
