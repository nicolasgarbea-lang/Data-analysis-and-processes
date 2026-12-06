import { useQuery, type QueryClient } from "@tanstack/react-query";
import type { BatterySettings, DayPlan, LiveLogEntry, LivePlan, LivePlanRequest, LiveStatus, Meta, ModelsOverview, MonthResult } from "./types";

const DATA = `${import.meta.env.BASE_URL}data`;
const API = (import.meta.env.VITE_API_BASE ?? "").replace(/\/$/, "");

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
  return (await res.json()) as T;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const j = await res.json();
      if (typeof j.detail === "string") message = j.detail;
      else if (Array.isArray(j.detail)) message = j.detail.map((d: { msg?: string }) => d.msg).join("; ");
    } catch {
      /* keep the generic message */
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

const forever = { staleTime: Infinity, gcTime: Infinity } as const;
const cached10m = { staleTime: Infinity, gcTime: 10 * 60_000 } as const;

export const fetchMeta = () => getJson<Meta>(`${DATA}/meta.json`);
export const fetchDay = (date: string) => getJson<DayPlan>(`${DATA}/days/${date}.json`);
export const fetchCustomPlan = (date: string, battery: BatterySettings) => postJson<DayPlan>(`${API}/api/plan`, { date, battery });
export const fetchMonths = () => getJson<{ months: string[] }>(`${API}/api/months`);
export const fetchModelsOverview = () => getJson<ModelsOverview>(`${API}/api/live/models`);

export const useMeta = () => useQuery({ queryKey: ["meta"], queryFn: fetchMeta, ...forever });
export const useDay = (date: string | undefined) =>
  useQuery({ queryKey: ["day", date], queryFn: () => fetchDay(date!), enabled: !!date, ...cached10m, placeholderData: (prev) => prev });

/** Is the Python planning service running? Checked once, then every 15 s while it is down. */
export const useApiHealth = () =>
  useQuery({
    queryKey: ["api-health"],
    queryFn: async () => {
      const res = await fetch(`${API}/api/health`);
      if (!res.ok) throw new Error("down");
      return true;
    },
    retry: false,
    refetchInterval: (q) => (q.state.data ? false : 15000),
    staleTime: 60000,
  });

export const useCustomPlan = (date: string | undefined, battery: BatterySettings, enabled: boolean) =>
  useQuery({
    queryKey: ["plan", date, battery],
    queryFn: () => fetchCustomPlan(date!, battery),
    enabled: enabled && !!date,
    ...cached10m,
    retry: false,
    placeholderData: (prev) => prev,
  });

/** Plans and settles one whole month with this battery ("YYYY-MM"; omitted = the test month). */
export const runMonth = (battery: BatterySettings, month?: string) => postJson<MonthResult>(`${API}/api/month`, { battery, ...(month ? { month } : {}) });
/** Months a battery can be replayed on, oldest first. */
export const useMonths = (enabled: boolean) =>
  useQuery({ queryKey: ["months"], queryFn: fetchMonths, enabled, retry: false, ...forever });

// ---- Plan live: tomorrow from today's data (needs the planning service) ----
export const getLiveStatus = () => getJson<LiveStatus>(`${API}/api/live/status`);
/** Downloads today's data. Slow: one to three minutes. */
export const refreshLive = (force = false) => postJson<LiveStatus>(`${API}/api/live/refresh`, { force });
export const planLive = (req: LivePlanRequest) => postJson<LivePlan>(`${API}/api/live/plan`, req);
export const getLiveLog = () => getJson<LiveLogEntry[]>(`${API}/api/live/log`);

export const useLiveStatus = (enabled: boolean) => useQuery({ queryKey: ["live-status"], queryFn: getLiveStatus, enabled, retry: false, staleTime: 60000 });
export const useLivePlan = (req: LivePlanRequest | null, enabled: boolean) =>
  useQuery({ queryKey: ["live-plan", req], queryFn: () => planLive(req!), enabled: enabled && !!req, retry: false, staleTime: Infinity, placeholderData: (prev) => prev });
export const useLiveLog = (enabled: boolean) => useQuery({ queryKey: ["live-log"], queryFn: getLiveLog, enabled, retry: false, staleTime: 60000 });

// ---- monthly rolling-window retraining ----
export const startRetrain = (force = false, retune: boolean | null = null) => postJson<ModelsOverview>(`${API}/api/live/retrain`, { force, retune });
/** Model versions and update log; polls every 3 s while an update runs, idle otherwise. */
export const useModelsOverview = (enabled: boolean) =>
  useQuery({
    queryKey: ["live-models"],
    queryFn: fetchModelsOverview,
    enabled,
    retry: false,
    staleTime: 60000,
    refetchInterval: (q) => (q.state.data?.status.running ? 3000 : false),
  });

// ---- Prefetch helpers (called on link/button hover for instant transitions) ----

export function prefetchDay(qc: QueryClient, date: string, battery?: BatterySettings) {
  qc.prefetchQuery({ queryKey: ["day", date], queryFn: () => fetchDay(date), ...cached10m });
  if (battery && qc.getQueryData(["api-health"]) === true) {
    qc.prefetchQuery({ queryKey: ["plan", date, battery], queryFn: () => fetchCustomPlan(date, battery), ...cached10m });
  }
}

export function prefetchPredictData(qc: QueryClient) {
  if (qc.getQueryData(["api-health"]) !== true) return;
  qc.prefetchQuery({ queryKey: ["live-status"], queryFn: getLiveStatus, staleTime: 60000 });
  qc.prefetchQuery({ queryKey: ["live-log"], queryFn: getLiveLog, staleTime: 60000 });
  qc.prefetchQuery({ queryKey: ["live-models"], queryFn: fetchModelsOverview, staleTime: 60000 });
}

export function prefetchInvestData(qc: QueryClient, date?: string) {
  const meta = qc.getQueryData<Meta>(["meta"]);
  const target = date ?? meta?.days.find((d) => d.split === "test")?.date ?? meta?.days[0]?.date;
  if (qc.getQueryData(["api-health"]) === true) {
    qc.prefetchQuery({ queryKey: ["months"], queryFn: fetchMonths, ...forever });
  }
  if (target) prefetchDay(qc, target, meta?.battery);
}

/** Keeps inactive cached day/plan/month entries bounded so long sessions stay light on RAM. */
const EVICTABLE_KEYS = new Set(["day", "plan", "month", "live-plan"]);
const MAX_INACTIVE_ENTRIES = 48;

export function attachCacheCleaner(qc: QueryClient) {
  const cache = qc.getQueryCache();
  let scheduled = false;
  return cache.subscribe((ev) => {
    if (ev.type !== "added" && ev.type !== "updated") return;
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      const inactive = cache
        .getAll()
        .filter((q) => EVICTABLE_KEYS.has(String(q.queryKey[0])) && q.getObserversCount() === 0 && q.state.fetchStatus === "idle");
      if (inactive.length <= MAX_INACTIVE_ENTRIES) return;
      inactive.sort((a, b) => a.state.dataUpdatedAt - b.state.dataUpdatedAt);
      for (const q of inactive.slice(0, inactive.length - MAX_INACTIVE_ENTRIES)) {
        cache.remove(q);
      }
    });
  });
}
