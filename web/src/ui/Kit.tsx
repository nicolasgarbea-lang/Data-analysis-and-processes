import type { ReactNode } from "react";
import { AlertCircleIcon, ChevronDownIcon, InfoIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { StartCommands } from "./StartService";

/** A section of the page: a thin rule, a title row (title left, actions right), then its content. No box around it. */
export function Panel({ title, description, actions, children, className }: { title?: ReactNode; description?: ReactNode; actions?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <section className={cn("relative min-w-0 border-t pt-5 before:absolute before:-top-px before:left-0 before:h-0.5 before:w-10 before:bg-(--masthead)", className)}>
      {(title || actions) && (
        <header className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            {title && <h2 className="text-[17px] leading-snug font-semibold tracking-[-0.01em]">{title}</h2>}
            {description && <p className="text-[13px] text-muted-foreground">{description}</p>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className="min-w-0">{children}</div>
    </section>
  );
}

export type Tone = "good" | "bad";

/** A small (i) icon that explains the thing next to it on hover or keyboard focus. */
export function InfoTip({ children, label = "More information" }: { children: ReactNode; label?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" aria-label={label} className="inline-flex size-4 shrink-0 items-center justify-center rounded-full align-[-2px] text-muted-foreground/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <InfoIcon className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-72 text-xs leading-relaxed">
        {children}
      </TooltipContent>
    </Tooltip>
  );
}

/** Key numbers in a row, straight on the page, separated by hairlines. `dark`: large white figures on the navy band. */
export function Kpis({ items, dark = false }: { items: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: Tone; hint?: ReactNode }[]; dark?: boolean }) {
  return (
    <dl className={cn("grid grid-cols-1 gap-y-4 sm:grid-cols-[repeat(auto-fit,minmax(160px,1fr))] sm:divide-x", dark ? "sm:divide-white/15" : "sm:divide-(--rule-soft)")}>
      {items.map((it, i) => (
        <div key={i} className="@container min-w-0 sm:px-6 sm:first:pl-0 sm:last:pr-0">
          <dt className={cn("flex items-center gap-1 text-[13px]", dark ? "text-white/65 [&_button]:text-white/50 [&_button:hover]:text-white" : "text-muted-foreground")}>
            {it.label}
            {it.hint && <InfoTip label={`About ${typeof it.label === "string" ? it.label.toLowerCase() : "this number"}`}>{it.hint}</InfoTip>}
          </dt>
          <dd
            className={cn(
              "mt-1 leading-tight font-semibold tracking-[-0.02em] tabular-nums whitespace-nowrap",
              dark ? "text-[min(34px,12.5cqw)]" : "text-[26px]", // big figures, shrunk to fit narrow columns
              it.tone === "good" && (dark ? "text-[#4ade80]" : "text-(--saving)"),
              it.tone === "bad" && (dark ? "text-[#fb7185]" : "text-destructive"),
            )}
          >
            {it.value}
          </dd>
          {it.sub && <p className={cn("mt-0.5 text-xs", dark ? "text-white/55" : "text-muted-foreground")}>{it.sub}</p>}
        </div>
      ))}
    </dl>
  );
}

/** Switch between a few options: a shadcn tab list (grey track, white selected segment). */
export function Segmented<T extends string>({ value, options, onChange, label, className }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string; className?: string }) {
  return (
    <Tabs value={value} onValueChange={(v) => onChange(v as T)} className={className}>
      <TabsList aria-label={label} className="w-full">
        {options.map((o) => (
          <TabsTrigger key={o.value} value={o.value} className="px-2 text-[13px]">
            {o.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

/**
 * Page title with an optional line of context under it and actions on the right.
 * `band`: set on the navy band (full width, with a faint grid like chart paper).
 * `stats`: headline numbers shown large in the band.
 * `sheet`: a settings sheet follows and lifts up into the band; the numbers then sit above the results column
 * (see .band-sheet in styles.css).
 */
export function PageHead({ title, subtitle, children, band = false, stats, sheet = false, className }: { title: ReactNode; subtitle?: ReactNode; children?: ReactNode; band?: boolean; stats?: ReactNode; sheet?: boolean; className?: string }) {
  const head = (
    <div className="relative flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className={cn("text-[22px] leading-tight font-semibold tracking-[-0.01em]", band && "text-[26px] tracking-[-0.025em] sm:text-[34px]")}>{title}</h1>
        {subtitle && (
          <div
            className={cn(
              "mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted-foreground",
              band && "mt-3 gap-x-2 gap-y-2 text-white/75 [&>*]:inline-flex [&>*]:items-center [&>*]:rounded-full [&>*]:border [&>*]:border-white/12 [&>*]:bg-white/[0.06] [&>*]:px-2.5 [&>*]:py-[3px]",
            )}
          >
            {subtitle}
          </div>
        )}
      </div>
      {children && (
        <div
          className={cn(
            "flex flex-wrap items-center gap-2",
            band &&
              "[&_[data-variant=outline]]:border-white/25 [&_[data-variant=outline]]:bg-transparent [&_[data-variant=outline]]:text-white [&_[data-variant=outline]]:shadow-none [&_[data-variant=outline]:hover]:border-white/40 [&_[data-variant=outline]:hover]:bg-white/10",
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
  if (!band) return <div className={cn("mb-5", className)}>{head}</div>;
  return (
    <div
      className={cn(
        "band relative -mt-6 mb-8 bg-(--masthead) pt-7 pb-8 text-white [&_[data-variant=link]]:text-[#9cc2ff]",
        sheet && "band-sheet",
        className,
      )}
    >
      <div className="relative mx-auto max-w-[1360px] px-4 sm:px-6">
        {head}
        {stats && <div className="band-stats-row relative mt-8 border-t border-white/12 pt-6">{stats}</div>}
      </div>
    </div>
  );
}

const TONE_DOT = { good: "bg-[#22c55e]", warn: "bg-[#f59e0b]", bad: "bg-[#ef4444]" } as const; // bright enough on white and on the navy band

/** A coloured dot and a short status text; the title, if given, shows in a tooltip. */
export function Status({ tone, children, title }: { tone: "good" | "warn" | "bad"; children: ReactNode; title?: string }) {
  const body = (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className={cn("size-[7px] rounded-full", TONE_DOT[tone])} aria-hidden="true" />
      {children}
    </span>
  );
  if (!title) return body;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          {body}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-sm whitespace-pre-line">{title}</TooltipContent>
    </Tooltip>
  );
}

/** A section that opens and closes, with a chevron button as its trigger. */
export function Disclosure({ label, children, className, defaultOpen = false }: { label: ReactNode; children: ReactNode; className?: string; defaultOpen?: boolean }) {
  return (
    <Collapsible defaultOpen={defaultOpen} className={cn("group/disclosure", className)}>
      <CollapsibleTrigger asChild>
        <Button variant="link" className="h-auto gap-1 p-0 text-[13px] text-primary hover:no-underline">
          <ChevronDownIcon className="size-3.5 transition-transform group-data-[state=closed]/disclosure:-rotate-90" />
          {label}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-2">{children}</CollapsibleContent>
    </Collapsible>
  );
}

export function Loading({ children = "Loading…" }: { children?: ReactNode }) {
  return (
    <p className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
      <Spinner />
      {children}
    </p>
  );
}

export function ErrorLine({ children }: { children: ReactNode }) {
  return (
    <Alert variant="destructive">
      <AlertCircleIcon />
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}

/** Shown when the Python planning service is not running. */
export function Offline() {
  const isLocal = typeof window !== "undefined" && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname);
  return (
    <Card className="mx-auto my-[8vh] max-w-xl">
      <CardHeader>
        <CardTitle>The planning service is not running</CardTitle>
        <CardDescription>
          {isLocal ? "Start it in the project folder. This page reconnects by itself." : "The backend service is starting up or temporarily unavailable. This page reconnects automatically every 15 seconds."}
        </CardDescription>
      </CardHeader>
      {isLocal && (
        <CardContent>
          <StartCommands />
        </CardContent>
      )}
    </Card>
  );
}

/** Saves rows as a CSV file. */
export function downloadCsv(name: string, rows: (string | number)[][]) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([rows.map((r) => r.join(",")).join("\n") + "\n"], { type: "text/csv" }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
