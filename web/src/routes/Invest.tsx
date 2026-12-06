import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { prefetchDay, runMonth, useApiHealth, useCustomPlan, useDay, useMeta, useMonths } from "../data/api";
import type { BatterySettings, DayPlan, MonthResult } from "../data/types";
import { ChartLegend, LineChart, StackedColumns } from "../charts/Charts";
import { DayRail } from "../charts/DayRail";
import { BatteryControls, parkFrom, parkSettings, type BatteryPark } from "../ui/BatteryCard";
import { DayPicker, defaultDate } from "../ui/DayPicker";
import { ErrorLine, InfoTip, Kpis, Loading, Offline, PageHead, Panel, Segmented } from "../ui/Kit";
import { InfoIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { chf, dec1, int } from "../lib/format";

const route = getRouteApi("/battery");

type Compare = "add" | "none";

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

/** The thin rule between sections of a settings card. */
function SectionRule() {
  return (
    <div className="px-5 pt-1.5">
      <Separator className="bg-(--rule-soft)" />
    </div>
  );
}

/** A small labelled number input. */
/** One cost input: a clear name and its unit on the left (with a hover explanation), the number on the right. */
function NumberField({ id, label, unit, hint, value, onChange, min, max, step }: { id: string; label: string; unit: string; hint: ReactNode; value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_96px] items-center gap-3">
      <div className="min-w-0">
        <div className="flex items-center gap-1">
          <Label htmlFor={id} className="text-[13px] font-medium text-foreground">
            {label}
          </Label>
          <InfoTip label={`About ${label.toLowerCase()}`}>{hint}</InfoTip>
        </div>
        <div className="text-xs text-muted-foreground">{unit}</div>
      </div>
      <Input id={id} type="number" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="tabular-nums" />
    </div>
  );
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
  const [costKwh, setCostKwh] = useState(300);
  const [life, setLife] = useState(15);
  const [upkeep, setUpkeep] = useState(1.5);
  const [run, setRun] = useState<Run | null>(null);

  const allMonths = monthsQ.data?.months ?? [];
  const today = meta.data?.battery;
  const added = park ? parkSettings(park) : null;
  const candidate = today && added ? (compare === "add" ? combined(today, added) : added) : null;
  const periodMonths = allMonths; // every finished month with honest forecasts; grows by one each month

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
  // the battery price (CHF/kWh) at which the investment exactly pays back within its lifetime
  const breakEvenPrice = added.capacity_mwh > 0 ? (yearly * life) / (added.capacity_mwh * 1000 * (1 + (upkeep / 100) * life)) : 0;

  return (
    <>
      <PageHead
        band
        sheet
        title="Battery investment"
        subtitle="Replay a new battery on every finished month to see what it saves and when it pays back."
        stats={
          ready ? (
            <div style={{ opacity: stale ? 0.55 : 1 }}>
              <Kpis
                dark
                items={[
                  {
                    label: "Extra saving per year",
                    value: chf(yearly),
                    sub: `average of ${run!.months.length} months × 12`,
                    tone: yearly >= 0 ? "good" : "bad",
                    hint: `What the new battery adds to the yearly savings, by charging when electricity is cheap and discharging when it is expensive. Replayed on ${run!.months.length} real months, averaged and × 12. Upkeep is not taken off yet.`,
                  },
                  {
                    label: "Investment",
                    value: chf(investment),
                    sub: `${int(added.capacity_mwh)} MWh × CHF ${int(costKwh)}/kWh`,
                    hint: "What buying the new battery costs, once: its storage capacity × the battery price.",
                  },
                  {
                    label: "Break-even",
                    value: payback == null ? "Never" : `${dec1(payback)} years`,
                    tone: payback != null && payback <= life ? "good" : "bad",
                    sub: `lifetime ${life} years`,
                    hint: "Years until the yearly saving, minus upkeep, has paid back the investment. Green if that happens within the battery's lifetime.",
                  },
                  {
                    label: `Net gain over ${life} years`,
                    value: chf(lifetime),
                    tone: lifetime >= 0 ? "good" : "bad",
                    hint: `Everything the battery saves over its ${life} years, minus upkeep, minus the investment. Negative means it costs more than it saves at this price.`,
                  },
                ]}
              />
            </div>
          ) : run && !failed ? (
            <div className="grid max-w-md gap-2 text-white/70">
              <span>
                Replaying {run.months.length} month{run.months.length > 1 ? "s" : ""}… {done}/{results.length}
              </span>
              <Progress value={(100 * done) / Math.max(results.length, 1)} className="bg-white/15 [&>*]:bg-white" />
            </div>
          ) : (
            <p className="text-[17px] text-white/70">
              Set the battery and costs on the left, then press <span className="font-semibold text-white">Calculate</span>.
            </p>
          )
        }
      />

      <div className="layout">
        <Card className="settings min-w-0 gap-3.5 rounded-xl border-transparent bg-(--panel) pt-4 pb-5 [--card-spacing:--spacing(5)]">
          <CardHeader>
            <CardTitle>New battery</CardTitle>
          </CardHeader>
          <CardContent>
            <BatteryControls park={park} onChange={setPark} standard={today} idPrefix="inv" />
          </CardContent>
          <SectionRule />
          <CardHeader>
            <CardTitle>Compare with</CardTitle>
          </CardHeader>
          <CardContent>
            <Segmented
              label="Compare with"
              value={compare}
              onChange={setCompare}
              options={[
                { value: "add", label: `Add to today’s ${int(today.capacity_mwh)} MWh` },
                { value: "none", label: "No battery" },
              ]}
            />
          </CardContent>
          <SectionRule />
          <CardHeader>
            <CardTitle>Investment</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3">
            <NumberField
              id="inv-cost"
              label="Battery price"
              unit="CHF per kWh of storage"
              hint={
                <>
                  What the new battery costs to buy and install, per kWh it can store. Not the electricity price.
                  <br />
                  {int(added.capacity_mwh)} MWh × CHF {int(costKwh)}/kWh = {chf(investment)}, paid once.
                </>
              }
              min={0}
              step={10}
              value={costKwh}
              onChange={(v) => setCostKwh(Math.max(0, v))}
            />
            <NumberField
              id="inv-life"
              label="Lifetime"
              unit="years in use"
              hint="How many years the battery is used before it has to be replaced. Savings and upkeep are counted over these years, and the battery should pay back within them."
              min={1}
              max={40}
              step={1}
              value={life}
              onChange={(v) => setLife(Math.min(40, Math.max(1, v)))}
            />
            <NumberField
              id="inv-upkeep"
              label="Upkeep"
              unit="% of the price, per year"
              hint={
                <>
                  Yearly running costs: maintenance, inspections, insurance and repairs, as a share of the battery price.
                  <br />
                  {dec1(upkeep)} % of {chf(investment)} = {chf(upkeepYear)} per year, taken off the yearly saving.
                </>
              }
              min={0}
              max={20}
              step={0.5}
              value={upkeep}
              onChange={(v) => setUpkeep(Math.max(0, v))}
            />
          </CardContent>
          <SectionRule />
          <CardHeader>
            <CardTitle>Period</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3.5">
            {allMonths.length > 0 && (
              <p className="grid gap-0.5 text-[13px]">
                <span>
                  <b className="font-semibold">
                    {monthLabel(allMonths[0], "short")} – {monthLabel(allMonths[allMonths.length - 1], "short")}
                  </b>{" "}
                  · {allMonths.length} months
                </span>
                <span className="text-xs text-muted-foreground">A month is added once it is over and its data is in.</span>
              </p>
            )}
            <Button className="w-full" onClick={calculate} disabled={!allMonths.length || (!!run && !ready && !failed)}>
              {run && !ready && !failed ? `Calculating ${done}/${results.length}` : "Calculate"}
            </Button>
          </CardContent>
        </Card>

        <div className="stack">
          {failed && <ErrorLine>Could not run: {(failed.error as Error).message}</ErrorLine>}
          {ready && (
            <div className="stack" style={{ opacity: stale ? 0.55 : 1 }}>
              <p className="text-[13px] text-muted-foreground">
                {lifetime >= 0
                  ? `The new battery saves more than it costs: it pays back after ${dec1(payback ?? 0)} years and earns ${chf(lifetime)} over ${life} years.`
                  : `The new battery saves money every year, but at CHF ${int(costKwh)}/kWh the savings do not cover its price within ${life} years. It pays back below about CHF ${int(breakEvenPrice)}/kWh.`}
              </p>
              <div className="grid-2">
                <Panel title="Cash over the battery’s life">
                  <CashChart investment={investment} net={net} life={life} />
                </Panel>
                <Panel title="Extra saving per month">
                  <StackedColumns
                    labels={perMonth.map((m) => monthLabel(m.month, "short"))}
                    parts={[{ key: "extra", name: "Extra saving", color: "var(--saving)", values: perMonth.map((m) => m.extra) }]}
                    yFormat={kchf}
                    xTickEvery={perMonth.length > 18 ? 3 : 2}
                    height={240}
                    ariaLabel="Extra saving of the new battery, month by month"
                  />
                </Panel>
              </div>
              {stale && (
                <Alert>
                  <InfoIcon />
                  <AlertDescription>Settings changed. Press Calculate to update.</AlertDescription>
                </Alert>
              )}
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
    return { month, extra: cand.battery_value_chf - ref };
  });
}

const CashChart = memo(function CashChart({ investment, net, life }: { investment: number; net: number; life: number }) {
  const { labels, series, xTicks } = useMemo(() => {
    const years = Array.from({ length: life + 1 }, (_, t) => t);
    const values = years.map((t) => -investment + net * t);
    return {
      labels: years.map((t) => `Year ${t}`),
      series: [{ key: "cash", name: "Cumulative cash", values, color: "var(--saving)", width: 2.75 }],
      xTicks: years.filter((t) => t % Math.max(1, Math.ceil(life / 6)) === 0 || t === life),
    };
  }, [investment, net, life]);
  return (
    <LineChart
      labels={labels}
      series={series}
      yFormat={kchf}
      zero
      directLabels={false}
      marker
      height={240}
      ariaLabel="Cumulative cash of the investment, year by year"
      xTicks={xTicks}
      xTickFormat={(_, i) => `${i}y`}
    />
  );
});

// ---------- replay a past day ----------

const ReplayDay = memo(function ReplayDay({ battery }: { battery: BatterySettings }) {
  const meta = useMeta();
  const qc = useQueryClient();
  const search = route.useSearch();
  const navigate = useNavigate();
  const date = search.date ?? (meta.data ? defaultDate(meta.data) : undefined);
  const settled = useDebounced(battery, 300);
  const custom = useCustomPlan(date, settled, true);
  const base = useDay(date);
  const plan = custom.data ?? base.data;
  if (!meta.data || !date) return null;

  return (
    <section className="mt-16">
      <PageHead
        band
        className="mt-0"
        title="Replay a past day"
        subtitle="The forecast made the morning before, against what really happened."
        stats={plan && <ReplayKpis plan={plan} fetching={custom.isFetching} />}
      >
        <DayPicker
          meta={meta.data}
          date={date}
          onChange={(d) => navigate({ to: "/battery", search: { date: d }, resetScroll: false })}
          onPrefetch={(d) => prefetchDay(qc, d, settled)}
        />
      </PageHead>
      {custom.isError && <ErrorLine>This battery cannot be planned: {(custom.error as Error).message}</ErrorLine>}
      {plan && <ReplayBody plan={plan} fetching={custom.isFetching} />}
    </section>
  );
});

/** Average hourly forecast misses of a replayed day. */
function misses(plan: DayPlan) {
  const hours = plan.hours;
  const missD = hours.reduce((a, h) => a + Math.abs(h.demand_fc_mw - h.demand_actual_mw), 0) / hours.length;
  const priced = hours.filter((h) => h.price_fc != null);
  const missP = priced.reduce((a, h) => a + Math.abs((h.price_fc as number) - h.price_actual), 0) / Math.max(priced.length, 1);
  return { missD, missP };
}

function ReplayKpis({ plan, fetching }: { plan: DayPlan; fetching: boolean }) {
  const { missD, missP } = misses(plan);
  return (
    <div style={{ opacity: fetching ? 0.55 : 1, transition: "opacity .2s" }}>
      <Kpis
        dark
        items={[
          { label: "Battery saved that day", value: chf(plan.summary.realised_battery_saving_chf), tone: plan.summary.realised_battery_saving_chf >= 0 ? "good" : "bad" },
          { label: "Demand forecast miss", value: `${int(missD)} MW`, sub: "average per hour" },
          { label: "Price forecast miss", value: `${dec1(missP)} €/MWh`, sub: "average per hour" },
        ]}
      />
    </div>
  );
}

const ReplayBody = memo(function ReplayBody({ plan, fetching }: { plan: DayPlan; fetching: boolean }) {
  const { labels, ticks, demandSeries, priceSeries } = useMemo(() => {
    const hours = plan.hours;
    const labels = hours.map((h) => h.hour);
    const ticks = labels.map((_, i) => i).filter((i) => i % 4 === 0);
    return {
      labels,
      ticks,
      demandSeries: [
        { key: "a", name: "Actual", values: hours.map((h) => h.demand_actual_mw), color: "var(--ink-2)", width: 1.5 },
        { key: "f", name: "Forecast", values: hours.map((h) => h.demand_fc_mw), color: "var(--demand)", width: 2.75 },
      ],
      priceSeries: [
        { key: "a", name: "Actual", values: hours.map((h) => h.price_actual), color: "var(--ink-2)", width: 1.5 },
        { key: "f", name: "Forecast", values: hours.map((h) => h.price_fc), color: "var(--price)", width: 2.75 },
      ],
    };
  }, [plan]);
  return (
    <div className="stack" style={{ opacity: fetching ? 0.55 : 1, transition: "opacity .2s" }}>
      <div className="grid-2">
        <Panel title="Zurich demand, MW">
          <LineChart labels={labels} series={demandSeries} xTicks={ticks} directLabels={false} height={220} ariaLabel="Hourly demand forecast against actual demand" />
          <ChartLegend
            items={[
              { name: "Actual", color: "var(--ink-2)", kind: "thin" },
              { name: "Forecast", color: "var(--demand)" },
            ]}
          />
        </Panel>
        <Panel title="Day-ahead price, EUR/MWh">
          <LineChart labels={labels} series={priceSeries} xTicks={ticks} directLabels={false} height={220} ariaLabel="Hourly price forecast against actual price" />
          <ChartLegend
            items={[
              { name: "Actual", color: "var(--ink-2)", kind: "thin" },
              { name: "Forecast", color: "var(--price)" },
            ]}
          />
        </Panel>
      </div>
      <Panel title={`Battery, ${int(plan.battery.power_mw)} MW / ${int(plan.battery.capacity_mwh)} MWh`}>
        <div className="overflow-x-auto">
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
});
