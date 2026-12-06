import { useMemo, useState } from "react";
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import type { Meta } from "../data/types";
import { addDays, fmtLongDate } from "../lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/** "2026-10-15" <-> a local Date at midnight (the calendar works in local time). */
const toDate = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const toIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Previous / next buttons around a date picker, limited to the days we have plans for. */
export function DayPicker({ meta, date, onChange, onPrefetch }: { meta: Meta; date: string; onChange: (d: string) => void; onPrefetch?: (d: string) => void }) {
  const [open, setOpen] = useState(false);
  const first = meta.days[0].date;
  const last = meta.days[meta.days.length - 1].date;
  const day = useMemo(() => meta.days.find((d) => d.date === date), [meta.days, date]);
  const known = useMemo(() => new Set(meta.days.map((d) => d.date)), [meta.days]);
  const prev = addDays(date, -1);
  const next = addDays(date, 1);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button
        variant="outline"
        size="icon"
        onClick={() => onChange(prev)}
        onMouseEnter={() => prev >= first && onPrefetch?.(prev)}
        onFocus={() => prev >= first && onPrefetch?.(prev)}
        disabled={date <= first}
        aria-label="Previous day"
      >
        <ChevronLeftIcon />
      </Button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" className="min-w-52 justify-start font-normal" aria-label="Day">
            <CalendarIcon />
            {fmtLongDate(date)}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="end">
          <Calendar
            mode="single"
            selected={toDate(date)}
            defaultMonth={toDate(date)}
            startMonth={toDate(first)}
            endMonth={toDate(last)}
            weekStartsOn={1}
            disabled={(d) => !known.has(toIso(d))}
            onSelect={(d) => {
              if (d && known.has(toIso(d))) {
                onChange(toIso(d));
                setOpen(false);
              }
            }}
          />
        </PopoverContent>
      </Popover>
      <Button
        variant="outline"
        size="icon"
        onClick={() => onChange(next)}
        onMouseEnter={() => next <= last && onPrefetch?.(next)}
        onFocus={() => next <= last && onPrefetch?.(next)}
        disabled={date >= last}
        aria-label="Next day"
      >
        <ChevronRightIcon />
      </Button>
      {day?.is_holiday && <Badge variant="secondary">Holiday</Badge>}
    </div>
  );
}

export function defaultDate(meta: Meta) {
  return meta.days.find((d) => d.split === "test")?.date ?? meta.days[0].date;
}
