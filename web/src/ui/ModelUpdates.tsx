import { useEffect, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { startRetrain, useModelsOverview } from "../data/api";
import type { ModelVersion, RetrainRecord } from "../data/types";
import { dec2 } from "../lib/format";

const yearsText = (y: number | null) => (y == null ? "all history" : `the last ${y} years`);
const monthName = (key: string) => new Date(`${key}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

function versionLine(v: ModelVersion) {
  if (v.version === "shipped") return `the original model, trained on all data since 2019 up to ${monthName(v.data_until_month)}`;
  const win = v.window_years == null ? "all history" : `the last ${v.window_years} years`;
  return `trained on ${win}, up to ${monthName(v.data_until_month)}`;
}

function checkLine(r: RetrainRecord) {
  const verdict = r.accepted ? "updated" : "kept the old model";
  return `${r.target === "demand" ? "Demand" : "Price"}: new ${dec2(r.mae_new)} vs old ${dec2(r.mae_current)} ${r.unit} → ${verdict}`;
}

/** Card: which models the plan uses, the monthly rolling-window update and its log. */
export function ModelUpdates({ online }: { online: boolean }) {
  const qc = useQueryClient();
  const ov = useModelsOverview(online);
  const start = useMutation({
    mutationFn: (force: boolean) => startRetrain(force),
    onSuccess: (d) => qc.setQueryData(["live-models"], d),
  });

  // when an update finishes, plan tomorrow again with the new models
  const wasRunning = useRef(false);
  const running = !!ov.data?.status.running;
  useEffect(() => {
    if (wasRunning.current && !running) qc.invalidateQueries({ queryKey: ["live-plan"] });
    wasRunning.current = running;
  }, [running, qc]);

  if (!ov.data) return <p className="note">{ov.isError ? "Model information is not available." : "Loading…"}</p>;
  const d = ov.data;
  const s = d.settings;
  const last = d.log[0];

  return (
    <>
      <ul className="model-list">
        <li>
          <b>Demand model:</b> {versionLine(d.current.demand)}
        </li>
        <li>
          <b>Price model:</b> {versionLine(d.current.price)}
        </li>
      </ul>

      <p className="update-status">
        {running ? (
          <span className="chip warn">Updating: {d.status.step ?? "starting"}…</span>
        ) : d.due_month ? (
          <span className="chip warn">Update due for {monthName(d.due_month)}</span>
        ) : (
          <span className="chip good">Up to date (last month learned: {monthName(d.month_done)})</span>
        )}
      </p>
      {d.status.error && <p className="status error">The last update failed: {d.status.error}</p>}
      {!running && d.status.last?.result === "waiting" && <p className="note">{d.status.last.detail}</p>}
      {!running && d.status.last?.result === "up to date" && <p className="note">Nothing new to learn yet: the next month is not over.</p>}

      <div className="card-row">
        <button type="button" className="btn small" onClick={() => start.mutate(false)} disabled={running || start.isPending}>
          {running ? "Updating…" : "Run monthly update"}
        </button>
      </div>

      {last && (
        <p className="note">
          Last update ({monthName(last.month)}): {last.models.map(checkLine).join(". ")}.
        </p>
      )}

      <details className="mini-fold">
        <summary>How the monthly learning works</summary>
        <p className="note">
          When a month is over and its data is published (around the 3rd), each model is refit with that month added: demand on{" "}
          {yearsText(s.demand_window_years)}, price on {yearsText(s.price_window_years)} (with a window, the oldest month drops out). A new
          model is only used if it is not more than {Math.round(s.tolerance * 100)} % worse than the current one on the month that just ended (tested
          without seeing that month). Every {s.retune_every_months} months the model settings are tuned again
          {d.next_retune_after ? ` (next after ${monthName(d.next_retune_after)})` : ""}.
          {s.auto_after_download ? " The update starts by itself after “Get today’s data” when one is due." : ""}
        </p>
        <button type="button" className="btn quiet small" onClick={() => start.mutate(true)} disabled={running || start.isPending}>
          Force an update on the last month
        </button>
      </details>

      {d.log.length > 0 && (
        <details className="mini-fold">
          <summary>Update log ({d.log.length})</summary>
          <div className="table-scroll">
            <table className="data">
              <thead>
                <tr>
                  <th>Month</th>
                  <th>Model</th>
                  <th className="r">New</th>
                  <th className="r">Old</th>
                  <th className="r">Last week</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {d.log.flatMap((e) =>
                  e.models.map((r) => (
                    <tr key={`${e.at_utc}-${r.target}`}>
                      <td>{e.month}</td>
                      <td>
                        {r.target} ({r.window_years == null ? "all" : `${r.window_years} y`}){r.retuned ? ", re-tuned" : ""}
                      </td>
                      <td className="r">{dec2(r.mae_new)}</td>
                      <td className="r">{dec2(r.mae_current)}</td>
                      <td className="r">{dec2(r.mae_naive)}</td>
                      <td>{r.accepted ? "updated" : "kept old"}</td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
          <p className="note">Average miss per 4-hour block on the month (MW for demand, EUR/MWh for price). “Last week” = the simple rule.</p>
        </details>
      )}
    </>
  );
}
