import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { refreshLive, startRetrain, useApiHealth, useLiveLog, useLivePlan, useLiveStatus, useMeta, useModelsOverview } from "../data/api";
import type { LiveLogEntry, LivePlan, LivePlanRequest, LiveSource } from "../data/types";
import { LineChart, ChartLegend } from "../charts/Charts";
import { BatteryControls, parkFrom, parkSettings, type BatteryPark } from "../ui/BatteryCard";
import { downloadCsv, ErrorLine, Icon, Kpis, Loading, Offline, PageHead, Panel, Segmented, Status } from "../ui/Kit";
import { chf, dec1, dec2, fmtDayMonth, fmtLongDate, int } from "../lib/format";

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
        <button type="button" className="btn" onClick={() => refresh.mutate()} disabled={refresh.isPending}>
          <Icon name="refresh" className={refresh.isPending ? "spin" : ""} />
          {refresh.isPending ? `Reloading… ${elapsed}s` : "Reload data"}
        </button>
      </PageHead>
      {refresh.isError && <ErrorLine>Reload failed: {(refresh.error as Error).message}</ErrorLine>}

      <div className="layout">
        <aside className="panel settings">
          {park && meta.data && (
            <>
              <h2>Battery</h2>
              <BatteryControls park={park} onChange={setPark} standard={meta.data.battery} idPrefix="live" />
            </>
          )}
          <h2>Adjust forecast</h2>
          <InputsForm form={form} setForm={setForm} plan={p} capacity={park ? parkSettings(park).capacity_mwh : undefined} />
          <div className="settings-actions">
            <button type="button" className="btn primary" onClick={replan} disabled={!park || plan.isFetching}>
              {plan.isFetching ? "Planning…" : pending ? "Update plan (battery changed)" : "Update plan"}
            </button>
            <button type="button" className="btn" onClick={() => setForm(EMPTY_FORM)}>
              Reset
            </button>
          </div>
        </aside>

        <div className="stack">
          {plan.isError && <ErrorLine>Tomorrow could not be planned: {(plan.error as Error).message}</ErrorLine>}
          {!p && plan.isLoading && <Loading>Planning tomorrow…</Loading>}
          {p && (
            <div className="stack" style={{ opacity: plan.isFetching ? 0.55 : 1, transition: "opacity .2s" }}>
              <Kpis
                items={[
                  { label: "Energy to buy", value: `${int(p.summary.energy_to_buy_mwh)} MWh` },
                  { label: "Expected cost", value: chf(p.summary.expected_cost_chf) },
                  { label: "Battery saving", value: chf(p.summary.expected_battery_saving_chf), tone: p.summary.expected_battery_saving_chf >= 0 ? "good" : "bad" },
                ]}
              />
              {p.warnings.length > 0 && (
                <details className="more notices">
                  <summary>
                    {p.warnings.length} data notice{p.warnings.length > 1 ? "s" : ""}
                  </summary>
                  <ul>
                    {p.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </details>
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
        <button type="button" className="linklike" onClick={() => start.mutate()} disabled={start.isPending}>
          Run now
        </button>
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
  const fill = (v: number, lo: number, hi: number) => ({ "--fill": `${((v - lo) / (hi - lo)) * 100}%` }) as CSSProperties;
  return (
    <div className="form">
      <div className="slider">
        <label htmlFor="live-temp">
          <span>Temperature</span>
          <output htmlFor="live-temp">{signed(form.temp, "°C")}</output>
        </label>
        <input id="live-temp" type="range" min={-10} max={10} step={0.5} value={form.temp} style={fill(form.temp, -10, 10)} onChange={(e) => set({ temp: Number(e.target.value) })} />
      </div>
      <div className="slider">
        <label htmlFor="live-scale">
          <span>Demand</span>
          <output htmlFor="live-scale">{signed(form.scale, "%")}</output>
        </label>
        <input id="live-scale" type="range" min={-20} max={20} step={1} value={form.scale} style={fill(form.scale, -20, 20)} onChange={(e) => set({ scale: Number(e.target.value) })} />
      </div>
      <div className="field-row">
        <label className="field">
          <span>Gas, €/MWh</span>
          <input type="number" step={0.5} min={0} value={form.gas} placeholder={gasNow != null ? dec2(gasNow) : "latest"} onChange={(e) => set({ gas: e.target.value })} />
        </label>
        <label className="field">
          <span>Start level, MWh</span>
          <input type="number" step={1} min={0} max={capacity} value={form.soc} placeholder={plan ? dec1(plan.soc_start_mwh) : ""} onChange={(e) => set({ soc: e.target.value })} />
        </label>
      </div>
      <label className="toggle">
        <input type="checkbox" checked={form.holiday ?? calendarHoliday} onChange={(e) => set({ holiday: e.target.checked })} />
        <span>Holiday tomorrow</span>
      </label>
    </div>
  );
}

// ---------- forecast charts ----------

function ForecastPanel({ plan }: { plan: LivePlan }) {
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
}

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

function BidsPanel({ plan }: { plan: LivePlan }) {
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
        <button type="button" className="btn primary" onClick={download} disabled={!plan.bids.length}>
          <Icon name="download" />
          Download CSV
        </button>
      }
    >
      <div className="blocks">
        {plan.blocks.map((b) => {
          const kind = b.charge_mwh > 0.5 ? "store" : b.discharge_mwh > 0.5 ? "use" : "buy";
          return (
            <div key={b.block} className={`blk ${kind}`}>
              <span className="blk-time">{b.label}</span>
              <span className="blk-word">{kind === "store" ? "Store" : kind === "use" ? "Use battery" : "Buy"}</span>
              <b>{int(b.buy_mwh)} MWh</b>
              <small>
                {kind === "store" ? `+${int(b.charge_mwh)} MWh` : kind === "use" ? `−${int(b.discharge_mwh)} MWh` : `${int(b.price_fc)} €/MWh`}
              </small>
            </div>
          );
        })}
      </div>
      <details className="more">
        <summary>Hourly bids ({plan.bids.length})</summary>
        <div className="table-scroll">
          <table className="data">
            <thead>
              <tr>
                <th>Hour</th>
                <th className="r">City, MWh</th>
                <th className="r">Battery, MWh</th>
                <th className="r">Limit, €/MWh</th>
                <th className="r">Price fc.</th>
              </tr>
            </thead>
            <tbody>
              {plan.hours.map((h) => (
                <tr key={h.utc}>
                  <td className="num">{h.hour}</td>
                  <td className="r">{dec1(h.demand_bid_mwh)}</td>
                  <td className="r">{h.charge_bid_mwh > 0.05 ? dec1(h.charge_bid_mwh) : "–"}</td>
                  <td className="r">{h.charge_bid_mwh > 0.05 ? (h.charge_limit_eur_mwh == null ? "none" : dec2(h.charge_limit_eur_mwh)) : "–"}</td>
                  <td className="r">{dec1(h.price_fc)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </Panel>
  );
}

// ---------- past results ----------

function errors(e: LiveLogEntry) {
  const d = e.blocks.filter((b) => b.demand_actual_mw != null).map((b) => Math.abs(b.demand_fc_mw - (b.demand_actual_mw as number)));
  const p = e.blocks.filter((b) => b.price_actual != null).map((b) => Math.abs(b.price_fc - (b.price_actual as number)));
  return { demand: mean(d), price: mean(p) };
}

function TrackRecord({ entries, error }: { entries: LiveLogEntry[] | undefined; error: string | null }) {
  const [all, setAll] = useState(false);
  if (error) return <ErrorLine>Could not load: {error}</ErrorLine>;
  if (!entries) return <Loading />;
  if (!entries.length) return <p className="muted">No plans yet.</p>;
  // one row per delivery day: the latest plan made for it
  const byDay = new Map<string, LiveLogEntry>();
  for (const e of entries) {
    const prev = byDay.get(e.delivery_date);
    if (!prev || e.made_at_utc > prev.made_at_utc) byDay.set(e.delivery_date, e);
  }
  const rows = [...byDay.values()].sort((a, b) => b.delivery_date.localeCompare(a.delivery_date));
  const shown = all ? rows : rows.slice(0, 7);
  return (
    <>
      <div className="table-scroll">
        <table className="data">
          <thead>
            <tr>
              <th>Day</th>
              <th className="r">Bought, MWh</th>
              <th className="r">Expected cost</th>
              <th className="r">Demand miss, MW</th>
              <th className="r">Price miss, €/MWh</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((e) => {
              const er = errors(e);
              return (
                <tr key={e.delivery_date}>
                  <td>{fmtDayMonth(e.delivery_date)}</td>
                  <td className="r">{int(e.summary.energy_to_buy_mwh)}</td>
                  <td className="r">{chf(e.summary.expected_cost_chf)}</td>
                  <td className="r">{er.demand == null ? <span className="muted">pending</span> : int(er.demand)}</td>
                  <td className="r">{er.price == null ? <span className="muted">pending</span> : dec1(er.price)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length > 7 && (
        <button type="button" className="btn xs" style={{ marginTop: "12px" }} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      )}
    </>
  );
}
