import type { ReactNode } from "react";
import { StartCommands } from "./StartService";

/** A white card with an optional title row (title left, actions right). */
export function Panel({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <section className={`panel ${className ?? ""}`}>
      {(title || actions) && (
        <header className="panel-head">
          {title && <h2>{title}</h2>}
          {actions && <div className="panel-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export type Tone = "good" | "bad";

/** Key numbers in one strip, separated by hairlines. */
export function Kpis({ items }: { items: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: Tone }[] }) {
  return (
    <dl className="summary">
      {items.map((it, i) => (
        <div key={i} className={it.tone ?? ""}>
          <dt>{it.label}</dt>
          <dd>{it.value}</dd>
          {it.sub && <small>{it.sub}</small>}
        </div>
      ))}
    </dl>
  );
}

/** Switch between a few options. */
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Page title with an optional line of context under it and actions on the right. */
export function PageHead({ title, subtitle, children }: { title: ReactNode; subtitle?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {subtitle && <div className="subtitle">{subtitle}</div>}
      </div>
      {children && <div className="page-head-actions">{children}</div>}
    </div>
  );
}

/** A coloured dot and a short status text. */
export function Status({ tone, children, title }: { tone: "good" | "warn" | "bad"; children: ReactNode; title?: string }) {
  return (
    <span className="status" title={title}>
      <i className={tone} />
      {children}
    </span>
  );
}

const ICONS = {
  refresh: (
    <>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 4v5h-5" />
    </>
  ),
  download: (
    <>
      <path d="M12 4v11" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 20h14" />
    </>
  ),
  external: (
    <>
      <path d="M14 4h6v6" />
      <path d="M20 4 11 13" />
      <path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </>
  ),
  left: <path d="m15 6-6 6 6 6" />,
  right: <path d="m9 6 6 6-6 6" />,
};

/** Line icons in one stroke weight. */
export function Icon({ name, className }: { name: keyof typeof ICONS; className?: string }) {
  return (
    <svg className={`icon ${className ?? ""}`} viewBox="0 0 24 24" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

export function Loading({ children = "Loading…" }: { children?: ReactNode }) {
  return (
    <p className="loading">
      <span className="spinner" aria-hidden="true" />
      {children}
    </p>
  );
}

export function ErrorLine({ children }: { children: ReactNode }) {
  return <p className="error-line">{children}</p>;
}

/** Shown when the Python planning service is not running. */
export function Offline() {
  const isLocal = typeof window !== "undefined" && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname);
  return (
    <div className="panel offline">
      <h2>The planning service is not running</h2>
      {isLocal ? (
        <>
          <p>Start it in the project folder. This page reconnects by itself.</p>
          <StartCommands />
        </>
      ) : (
        <p>The backend service is starting up or temporarily unavailable. This page reconnects automatically every 15 seconds.</p>
      )}
    </div>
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
