import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { refreshLive, startRetrain, useApiHealth, useLiveLog, useLivePlan, useLiveStatus, useMeta, useModelsOverview } from "../data/api";
import type { LiveLogEntry, LivePlan, LivePlanRequest, LiveSource } from "../data/types";
import { LineChart, ChartLegend } from "../charts/Charts";
import { BatteryControls, parkFrom, parkSettings, type BatteryPark } from "../ui/BatteryCard";
import { DownloadIcon, RefreshCwIcon, TriangleAlertIcon } from "lucide-react";
import { downloadCsv, Disclosure, ErrorLine, Kpis, Loading, Offline, PageHead, Panel, Segmented, Status } from "../ui/Kit";
import { SwitchField } from "../ui/BatteryCard";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Slider as UiSlider } from "@/components/ui/slider";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { blockHours, chf, dec1, dec2, fmtDayMonth, fmtLongDate, int } from "../lib/format";

// ---------- helpers ----------

/** Timestamps from the service are UTC; accept "2026-11-21T09:00:00Z", "+00:00" or a bare "2026-11-21 09:00:00". */
function parseUtc(s: string | null | undefined): Date | null {
  if (!s) return null;
  let t = s.trim().replace(" ", "T");
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) t += "T00:00:00";
  if (!/(Z|[+-]\d{2}:?\d{2})$/.test(t)) t += "Z";
  const d = new Date(t);
  return isNaN(d.getTime()) ? null : d;
}
const zurichDayTime = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Zurich", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const atDayTime = (s: string | null | undefined) => {
  const d = parseUtc(s);
  return d ? zurichDayTime.format(d) : "–";
};
const monthName = (key: string) => new Date(`${key}-01T00:00:00`).toLocaleDateString("en-GB", { month: "short", year: "numeric" });
const isBad = (s: LiveSource) => !s.ok;
const isWarn = (s: LiveSource) => s.ok && /estimat|stale/i.test(s.message);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

function useElapsed(running: boolean) {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    if (!running) return;
    setSec(0);
    const start = Date.now();
    const t = setInterval(() => setSec(Math.round((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(t);
  }, [running]);
  return sec;
}

// ---------- page ----------

interface Form {
  temp: number;
  holiday: boolean | null; // null = follow the calendar
  gas: string; // "" = latest stored value
  scale: number;
  soc: string; // "" = what the plan carries over
}
const EMPTY_FORM: Form = { temp: 0, holiday: null, gas: "", scale: 0, soc: "" };

export function Predict() {
  const meta = useMeta();
  const health = useApiHealth();
  const online = health.data === true;
  const qc = useQueryClient();

  const [req, setReq] = useState<LivePlanRequest | null>(null);
  useEffect(() => {
    if (meta.data && !req) setReq({ battery: meta.data.battery });
  }, [meta.data, req]);

  const status = useLiveStatus(online);
  const plan = useLivePlan(req, online);
  const log = useLiveLog(online);
  const madeAt = plan.data?.made_at_utc;
  useEffect(() => {
    if (madeAt) qc.invalidateQueries({ queryKey: ["live-log"] }); // a standard plan is saved to the track record
  }, [madeAt, qc]);
  const [form, setForm] = useState<Form>(EMPTY_FORM);
  const [park, setPark] = useState<BatteryPark | null>(null);
  useEffect(() => {
    if (meta.data && !park) setPark(parkFrom(meta.data.battery));
  }, [meta.data, park]);

  const refresh = useMutation({
    mutationFn: () => refreshLive(true),
    onSuccess: (s) => {
      qc.setQueryData(["live-status"], s);
      qc.invalidateQueries({ queryKey: ["live-plan"] });
      qc.invalidateQueries({ queryKey: ["live-log"] });
      qc.invalidateQueries({ queryKey: ["live-models"] }); // a download can start the monthly model update
    },
  });
  const elapsed = useElapsed(refresh.isPending);

  if (health.isLoading) return <Loading>Connecting to the planning service…</Loading>;
  if (!online) return <Offline />;
  if (meta.isError) return <ErrorLine>App data missing. Run “python -m src.export.export_web”, then reload.</ErrorLine>;

  const p = plan.data;
  const sources = status.data?.sources ?? p?.sources ?? [];
  const delivery = p?.delivery_date ?? status.data?.delivery_date;
  const nBad = sources.filter(isBad).length;
  const nWarn = sources.filter(isWarn).length;

  const replan = () => {
    if (!park) return;
    const gas = form.gas.trim() === "" ? null : Number(form.gas);
    const soc = form.soc.trim() === "" ? undefined : Number(form.soc);
    setReq({
      battery: parkSettings(park),
      ...(soc != null && isFinite(soc) ? { soc_start_mwh: soc } : {}),
      overrides: { temp_shift_c: form.temp, is_holiday: form.holiday, gas_eur_mwh: gas != null && isFinite(gas) ? gas : null, demand_scale_pct: form.scale },
    });
  };
  const pending = !!(park && req && JSON.stringify(parkSettings(park)) !== JSON.stringify(req.battery));

  return (
    <>
      <PageHead
        band
        sheet
        stats={
          p ? (
            <div style={{ opacity: plan.isFetching ? 0.55 : 1, transition: "opacity .2s" }}>
              <Kpis
                dark
                items={[
                  { label: "Energy to buy", value: `${int(p.summary.energy_to_buy_mwh)} MWh` },
                  { label: "Expected cost", value: chf(p.summary.expected_cost_chf) },
                  { label: "Battery saving", value: chf(p.summary.expected_battery_saving_chf), tone: p.summary.expected_battery_saving_chf >= 0 ? "good" : "bad" },
                ]}
              />
            </div>
          ) : (
            <p className="text-white/60">{plan.isLoading ? "Planning tomorrow…" : "No plan yet."}</p>
          )
        }
        title={delivery ? `Plan for ${fmtLongDate(delivery)}` : "Plan for tomorrow"}
        subtitle={
          <>
            {meta.data && <span>Bids due {meta.data.gate_closure_local}</span>}
            <Status tone={nBad ? "bad" : nWarn ? "warn" : "good"} title={sources.map((s) => `${s.label}: ${s.ok ? s.message || "up to date" : "missing"}`).join("\n")}>
              {sources.length === 0 ? "No data yet" : nBad ? `${nBad} source${nBad > 1 ? "s" : ""} missing` : nWarn ? `${nWarn} source${nWarn > 1 ? "s" : ""} estimated` : "Data up to date"}
              {status.data?.fetched_at_utc && `, ${atDayTime(status.data.fetched_at_utc)}`}
            </Status>
            <ModelStatus online={online} />
          </>
        }
      >
        <Button variant="outline" onClick={() => refresh.mutate()} disabled={refresh.isPending}>
          <RefreshCwIcon data-icon="inline-start" className={refresh.isPending ? "animate-spin" : ""} />
          {refresh.isPending ? `Reloading… ${elapsed}s` : "Reload data"}
        </Button>
      </PageHead>
      {refresh.isError && <ErrorLine>Reload failed: {(refresh.error as Error).message}</ErrorLine>}

      <div className="layout">
        <Card className="settings min-w-0 gap-3.5 rounded-xl border-transparent bg-(--panel) pt-4 pb-5 [--card-spacing:--spacing(5)]">
          {park && meta.data && (
            <>
              <CardHeader>
                <CardTitle>Battery</CardTitle>
              </CardHeader>
              <CardContent>
                <BatteryControls park={park} onChange={setPark} standard={meta.data.battery} idPrefix="live" />
              </CardContent>
              <div className="px-5 pt-1.5">
                <Separator className="bg-(--rule-soft)" />
              </div>
            </>
          )}
          <CardHeader>
            <CardTitle>Adjust forecast</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-5">
            <InputsForm form={form} setForm={setForm} plan={p} capacity={park ? parkSettings(park).capacity_mwh : undefined} />
            <div className="flex gap-2">
              <Button className="h-auto min-h-8 min-w-0 flex-1 py-1.5 whitespace-normal" onClick={replan} disabled={!park || plan.isFetching}>
                {plan.isFetching ? "Planning…" : pending ? "Update plan (battery changed)" : "Update plan"}
              </Button>
              <Button variant="outline" onClick={() => setForm(EMPTY_FORM)}>
                Reset
              </Button>
            </div>
          </CardContent>
        </Card>

        <div className="stack">
          {plan.isError && <ErrorLine>Tomorrow could not be planned: {(plan.error as Error).message}</ErrorLine>}
          {!p && plan.isLoading && <Loading>Planning tomorrow…</Loading>}
          {p && (
            <div className="stack" style={{ opacity: plan.isFetching ? 0.55 : 1, transition: "opacity .2s" }}>
              {p.warnings.length > 0 && (
                <Disclosure label={`${p.warnings.length} data notice${p.warnings.length > 1 ? "s" : ""}`}>
                  <Alert className="border-amber-200 bg-amber-50 text-amber-900">
                    <TriangleAlertIcon />
                    <AlertDescription className="text-amber-900">
                      <ul className="grid list-disc gap-1 pl-4">
                        {p.warnings.map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    </AlertDescription>
                  </Alert>
                </Disclosure>
              )}
              <ForecastPanel plan={p} />
              <BidsPanel plan={p} />
            </div>
          )}
          <Panel title="Past results">
            <TrackRecord entries={log.data} error={log.isError ? (log.error as Error).message : null} />
          </Panel>
        </div>
      </div>
    </>
  );
}

// ---------- monthly model update, as one status ----------

function ModelStatus({ online }: { online: boolean }) {
  const qc = useQueryClient();
  const ov = useModelsOverview(online);
  const start = useMutation({ mutationFn: () => startRetrain(false), onSuccess: (d) => qc.setQueryData(["live-models"], d) });
  const wasRunning = useRef(false);
  const running = !!ov.data?.status.running;
  useEffect(() => {
    if (wasRunning.current && !running) qc.invalidateQueries({ queryKey: ["live-plan"] }); // plan again with the new models
    wasRunning.current = running;
  }, [running, qc]);
  if (!ov.data) return null;
  const d = ov.data;
  if (running) return <Status tone="warn">Updating models…</Status>;
  if (d.due_month)
    return (
      <Status tone="warn">
        Model update due ·{" "}
        <Button variant="link" size="xs" className="h-auto p-0" onClick={() => start.mutate()} disabled={start.isPending}>
          Run now
        </Button>
      </Status>
    );
  return (
    <Status tone={d.status.error ? "bad" : "good"} title={d.status.error ? `Last update failed: ${d.status.error}` : undefined}>
      Models trained to {monthName(d.month_done)}
    </Status>
  );
}

// ---------- adjust forecast ----------

function InputsForm({ form, setForm, plan, capacity }: { form: Form; setForm: (f: Form) => void; plan: LivePlan | undefined; capacity: number | undefined }) {
  const set = (patch: Partial<Form>) => setForm({ ...form, ...patch });
  const gasNow = plan?.inputs.find((i) => /gas/i.test(i.key))?.values.find((v) => v != null);
  const calendarHoliday = plan ? plan.is_holiday && plan.overrides.is_holiday == null : false;
  const signed = (v: number, unit: string) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${dec1(Math.abs(v))} ${unit}`;
  return (
    <div className="grid gap-4">
      <FormSlider id="live-temp" label="Temperature" value={form.temp} min={-10} max={10} step={0.5} show={(v) => signed(v, "°C")} onChange={(v) => set({ temp: v })} />
      <FormSlider id="live-scale" label="Demand" value={form.scale} min={-20} max={20} step={1} show={(v) => signed(v, "%")} onChange={(v) => set({ scale: v })} />
      <div className="grid grid-cols-2 gap-3">
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor="live-gas" className="text-[13px] font-normal text-[#4b5563]">
            Gas, €/MWh
          </Label>
          <Input id="live-gas" type="number" step={0.5} min={0} value={form.gas} placeholder={gasNow != null ? dec2(gasNow) : "latest"} onChange={(e) => set({ gas: e.target.value })} className="tabular-nums" />
        </div>
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor="live-soc" className="text-[13px] font-normal text-[#4b5563]">
            Start level, MWh
          </Label>
          <Input id="live-soc" type="number" step={1} min={0} max={capacity} value={form.soc} placeholder={plan ? dec1(plan.soc_start_mwh) : ""} onChange={(e) => set({ soc: e.target.value })} className="tabular-nums" />
        </div>
      </div>
      <SwitchField id="live-holiday" label="Holiday tomorrow" checked={form.holiday ?? calendarHoliday} onChange={(v) => set({ holiday: v })} />
    </div>
  );
}

/** A slider centred on zero, with its signed value on the right. */
function FormSlider({ id, label, value, min, max, step, show, onChange }: { id: string; label: string; value: number; min: number; max: number; step: number; show: (v: number) => string; onChange: (v: number) => void }) {
  return (
    <div className="grid gap-2.5">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <Label htmlFor={id} className="text-[13px] font-normal text-[#4b5563]">
          {label}
        </Label>
        <output htmlFor={id} className="font-medium tabular-nums">
          {show(value)}
        </output>
      </div>
      <UiSlider id={id} min={min} max={max} step={step} value={[value]} onValueChange={([v]) => onChange(v)} aria-label={label} />
    </div>
  );
}

// ---------- forecast charts ----------

const ForecastPanel = memo(function ForecastPanel({ plan }: { plan: LivePlan }) {
  const [kind, setKind] = useState<"demand" | "price">("demand");
  return (
    <Panel
      title={kind === "demand" ? "Zurich demand, MW" : "Day-ahead price, EUR/MWh"}
      actions={
        <Segmented
          label="Forecast"
          value={kind}
          onChange={setKind}
          options={[
            { value: "demand", label: "Demand" },
            { value: "price", label: "Price" },
          ]}
        />
      }
    >
      <ContextChart plan={plan} kind={kind} />
    </Panel>
  );
});

/** Last 7 days (what happened) followed by tomorrow's forecast with its band, block by block. */
function ContextChart({ plan, kind }: { plan: LivePlan; kind: "demand" | "price" }) {
  const data = useMemo(() => {
    const recent = [...plan.recent].sort((a, b) => a.date.localeCompare(b.date));
    const nb = plan.blocks.length;
    const pad = (k: number) => Array<number | null>(k).fill(null);
    const labels: string[] = [];
    const dayOf: string[] = [];
    recent.forEach((d) =>
      plan.blocks.forEach((b) => {
        labels.push(`${fmtDayMonth(d.date)} ${b.label}`);
        dayOf.push(d.date);
      }),
    );
    plan.blocks.forEach((b) => {
      labels.push(`Tomorrow ${b.label}`);
      dayOf.push(plan.delivery_date);
    });
    const past = recent.flatMap((d) => {
      const v = kind === "demand" ? d.demand_mw : d.price;
      return Array.from({ length: nb }, (_, i) => v[i] ?? null);
    });
    const r = recent.length * nb;
    const pick = (dem: number | null, pr: number | null) => (kind === "demand" ? dem : pr);
    const fc = [...pad(r), ...plan.blocks.map((b) => pick(b.demand_fc_mw, b.price_fc))];
    return {
      labels,
      ticks: labels.map((_, i) => i).filter((i) => i % nb === 0),
      dayOf,
      actual: [...past, ...pad(nb)],
      fc,
      lo: [...pad(r), ...plan.blocks.map((b) => pick(b.demand_q10_mw, b.price_q10))],
      hi: [...pad(r), ...plan.blocks.map((b) => pick(b.demand_q90_mw, b.price_q90))],
    };
  }, [plan, kind]);

  const color = kind === "demand" ? "var(--demand)" : "var(--price)";
  const tint = kind === "demand" ? "var(--demand-tint)" : "var(--price-tint)";
  return (
    <>
      <LineChart
        labels={data.labels}
        ariaLabel={kind === "demand" ? "Demand of the last seven days and tomorrow's forecast" : "Price of the last seven days and tomorrow's forecast"}
        series={[
          { key: "actual", name: "Actual", values: data.actual, color: "var(--ink-2)", width: 1.5 },
          { key: "fc", name: "Forecast", values: data.fc, color, width: 2.75 },
        ]}
        band={{ lo: data.lo, hi: data.hi, color: tint }}
        xTicks={data.ticks}
        xTickFormat={(_, i) => (data.dayOf[i] === plan.delivery_date ? "Tomorrow" : fmtDayMonth(data.dayOf[i]))}
        directLabels={false}
        height={280}
      />
      <ChartLegend
        items={[
          { name: "Actual, last 7 days", color: "var(--ink-2)", kind: "thin" },
          { name: "Forecast", color },
          { name: "Likely range", color: tint, kind: "fill" },
        ]}
      />
    </>
  );
}

// ---------- bids ----------

const BidsPanel = memo(function BidsPanel({ plan }: { plan: LivePlan }) {
  const download = () =>
    downloadCsv(`bids_${plan.delivery_date}.csv`, [
      ["delivery_date", "hour_local", "hour_utc", "bid_for", "volume_mwh", "limit_price_eur_mwh"],
      ...plan.bids.map((b) => [
        plan.delivery_date,
        b.hour,
        b.utc,
        b.bid_type === "charge" ? "battery" : "city",
        b.volume_mwh.toFixed(3),
        b.limit_price_eur_mwh == null ? "" : b.limit_price_eur_mwh.toFixed(2),
      ]),
    ]);
  return (
    <Panel
      title="Bids"
      actions={
        <Button onClick={download} disabled={!plan.bids.length}>
          <DownloadIcon data-icon="inline-start" />
          Download CSV
        </Button>
      }
    >
      <div className="mt-1 mb-3.5 grid grid-cols-2 overflow-hidden rounded-lg border sm:grid-cols-3 xl:grid-cols-6">
        {plan.blocks.map((b) => {
          const kind = b.charge_mwh > 0.5 ? "store" : b.discharge_mwh > 0.5 ? "use" : "buy";
          return (
            <div
              key={b.block}
              className={cn(
                "-mb-px -ml-px grid content-start gap-px border-t-[3px] border-l border-l-border border-t-transparent px-3 pt-2.5 pb-[11px] shadow-[inset_0_-1px_0_var(--border)]",
                kind === "store" && "border-t-(--charge) bg-(--charge-tint)",
                kind === "use" && "border-t-(--use) bg-(--use-tint)",
              )}
            >
              <span className="text-xs text-muted-foreground tabular-nums">{blockHours(b.label)}</span>
              <span className={cn("text-[13px] font-semibold text-[#4b5563]", kind === "store" && "text-[#b45309]", kind === "use" && "text-(--use)")}>
                {kind === "store" ? "Store" : kind === "use" ? "Use battery" : "Buy"}
              </span>
              <b className="mt-0.5 text-base font-semibold tabular-nums">{int(b.buy_mwh)} MWh</b>
              <small className="text-xs text-muted-foreground tabular-nums">
                {kind === "store" ? `+${int(b.charge_mwh)} MWh` : kind === "use" ? `−${int(b.discharge_mwh)} MWh` : `${int(b.price_fc)} €/MWh`}
              </small>
            </div>
          );
        })}
      </div>
      <Disclosure label={`Hourly bids (${plan.bids.length})`}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Hour</TableHead>
              <TableHead className="text-right">City, MWh</TableHead>
              <TableHead className="text-right">Battery, MWh</TableHead>
              <TableHead className="text-right">Limit, €/MWh</TableHead>
              <TableHead className="text-right">Price fc.</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="tabular-nums">
            {plan.hours.map((h) => (
              <TableRow key={h.utc}>
                <TableCell>{h.hour}</TableCell>
                <TableCell className="text-right">{dec1(h.demand_bid_mwh)}</TableCell>
                <TableCell className="text-right">{h.charge_bid_mwh > 0.05 ? dec1(h.charge_bid_mwh) : "–"}</TableCell>
                <TableCell className="text-right">{h.charge_bid_mwh > 0.05 ? (h.charge_limit_eur_mwh == null ? "none" : dec2(h.charge_limit_eur_mwh)) : "–"}</TableCell>
                <TableCell className="text-right">{dec1(h.price_fc)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Disclosure>
    </Panel>
  );
});

// ---------- past results ----------

function errors(e: LiveLogEntry) {
  const d = e.blocks.filter((b) => b.demand_actual_mw != null).map((b) => Math.abs(b.demand_fc_mw - (b.demand_actual_mw as number)));
  const p = e.blocks.filter((b) => b.price_actual != null).map((b) => Math.abs(b.price_fc - (b.price_actual as number)));
  return { demand: mean(d), price: mean(p) };
}

const TrackRecord = memo(function TrackRecord({ entries, error }: { entries: LiveLogEntry[] | undefined; error: string | null }) {
  const [all, setAll] = useState(false);
  const rows = useMemo(() => {
    if (!entries?.length) return [];
    // one row per delivery day: the latest plan made for it
    const byDay = new Map<string, LiveLogEntry>();
    for (const e of entries) {
      const prev = byDay.get(e.delivery_date);
      if (!prev || e.made_at_utc > prev.made_at_utc) byDay.set(e.delivery_date, e);
    }
    return [...byDay.values()].sort((a, b) => b.delivery_date.localeCompare(a.delivery_date));
  }, [entries]);
  if (error) return <ErrorLine>Could not load: {error}</ErrorLine>;
  if (!entries) return <Loading />;
  if (!rows.length) return <p className="text-sm text-muted-foreground">No plans yet.</p>;
  const shown = all ? rows : rows.slice(0, 7);
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Day</TableHead>
            <TableHead className="text-right">Bought, MWh</TableHead>
            <TableHead className="text-right">Expected cost</TableHead>
            <TableHead className="text-right">Demand miss, MW</TableHead>
            <TableHead className="text-right">Price miss, €/MWh</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="tabular-nums">
          {shown.map((e) => {
            const er = errors(e);
            const pending = <span className="text-muted-foreground">pending</span>;
            return (
              <TableRow key={e.delivery_date}>
                <TableCell>{fmtDayMonth(e.delivery_date)}</TableCell>
                <TableCell className="text-right">{int(e.summary.energy_to_buy_mwh)}</TableCell>
                <TableCell className="text-right">{chf(e.summary.expected_cost_chf)}</TableCell>
                <TableCell className="text-right">{er.demand == null ? pending : int(er.demand)}</TableCell>
                <TableCell className="text-right">{er.price == null ? pending : dec1(er.price)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {rows.length > 7 && (
        <Button variant="outline" size="sm" className="mt-3" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${rows.length}`}
        </Button>
      )}
    </>
  );
});
