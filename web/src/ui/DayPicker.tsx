import type { Meta } from "../data/types";
import { addDays } from "../lib/format";
import { Icon } from "./Kit";

/** Previous / next buttons around a date field, limited to the days we have plans for. */
export function DayPicker({ meta, date, onChange }: { meta: Meta; date: string; onChange: (d: string) => void }) {
  const first = meta.days[0].date;
  const last = meta.days[meta.days.length - 1].date;
  const day = meta.days.find((d) => d.date === date);
  return (
    <div className="daypicker">
      <button type="button" className="btn square" onClick={() => onChange(addDays(date, -1))} disabled={date <= first} aria-label="Previous day">
        <Icon name="left" />
      </button>
      <input
        type="date"
        aria-label="Day"
        value={date}
        min={first}
        max={last}
        onChange={(e) => {
          const v = e.target.value;
          if (v >= first && v <= last) onChange(v);
        }}
      />
      <button type="button" className="btn square" onClick={() => onChange(addDays(date, 1))} disabled={date >= last} aria-label="Next day">
        <Icon name="right" />
      </button>
      {day?.is_holiday && <span className="tag">Holiday</span>}
    </div>
  );
}

export function defaultDate(meta: Meta) {
  return meta.days.find((d) => d.split === "test")?.date ?? meta.days[0].date;
}
