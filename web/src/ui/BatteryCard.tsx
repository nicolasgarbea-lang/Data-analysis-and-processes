import type { BatterySettings } from "../data/types";
import { dec1, int, pct } from "../lib/format";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Slider as UiSlider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Disclosure } from "./Kit";

/** A battery park: `units` identical batteries. Power and capacity are per unit; the other settings are shared. */
export interface BatteryPark {
  units: number;
  unit: BatterySettings;
}

export const parkFrom = (b: BatterySettings): BatteryPark => ({ units: 1, unit: { ...b } });

/** What the optimiser sees: the units act as one big battery (same efficiency, limits and wear). */
export function parkSettings(p: BatteryPark): BatterySettings {
  return { ...p.unit, power_mw: p.unit.power_mw * p.units, capacity_mwh: p.unit.capacity_mwh * p.units };
}

export const sameBattery = (a: BatterySettings, b: BatterySettings) => JSON.stringify(a) === JSON.stringify(b);

interface SliderProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  show: (v: number) => string;
  onChange: (v: number) => void;
}

/** A labelled shadcn slider with its value shown on the right. */
export function Slider({ id, label, value, min, max, step, show, onChange }: SliderProps) {
  return (
    <div className="grid gap-2">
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

/** A switch with its label on the right. */
export function SwitchField({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center gap-2">
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
      <Label htmlFor={id} className="text-[13px] font-normal text-[#4b5563]">
        {label}
      </Label>
    </div>
  );
}

/** The battery controls used on every page that plans with a battery. */
export function BatteryControls({ park, onChange, standard, idPrefix }: { park: BatteryPark; onChange: (p: BatteryPark) => void; standard: BatterySettings; idPrefix: string }) {
  const u = park.unit;
  const setUnit = (patch: Partial<BatterySettings>) => onChange({ ...park, unit: { ...u, ...patch } });
  const total = parkSettings(park);
  const changed = !sameBattery(total, standard);
  const id = (s: string) => `${idPrefix}-${s}`;
  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[15px] font-semibold tabular-nums">
          {int(total.power_mw)} MW · {int(total.capacity_mwh)} MWh
        </span>
        <Button variant="outline" size="xs" onClick={() => onChange(parkFrom(standard))} disabled={!changed}>
          Reset
        </Button>
      </div>
      <Slider id={id("units")} label="Units" value={park.units} min={1} max={10} step={1} show={(v) => `${v}×`} onChange={(v) => onChange({ ...park, units: v })} />
      <Slider id={id("power")} label="Power per unit" value={u.power_mw} min={1} max={100} step={1} show={(v) => `${v} MW`} onChange={(v) => setUnit({ power_mw: v })} />
      <Slider id={id("capacity")} label="Capacity per unit" value={u.capacity_mwh} min={2} max={200} step={2} show={(v) => `${v} MWh`} onChange={(v) => setUnit({ capacity_mwh: v })} />
      <Slider
        id={id("eff")}
        label="Efficiency"
        value={u.round_trip_efficiency}
        min={0.7}
        max={1}
        step={0.01}
        show={(v) => pct(v * 100)}
        onChange={(v) => setUnit({ round_trip_efficiency: v })}
      />
      <Disclosure label="Advanced">
        <div className="grid gap-4">
        <Slider id={id("wear")} label="Wear cost" value={u.wear_cost_eur_per_mwh} min={0} max={30} step={0.5} show={(v) => `${dec1(v)} €/MWh`} onChange={(v) => setUnit({ wear_cost_eur_per_mwh: v })} />
        <Slider
          id={id("socmin")}
          label="Min. charge"
          value={u.soc_min_frac}
          min={0}
          max={0.4}
          step={0.05}
          show={(v) => pct(v * 100)}
          onChange={(v) => setUnit({ soc_min_frac: Math.min(v, u.soc_max_frac - 0.1) })}
        />
        <Slider
          id={id("socmax")}
          label="Max. charge"
          value={u.soc_max_frac}
          min={0.6}
          max={1}
          step={0.05}
          show={(v) => pct(v * 100)}
          onChange={(v) => setUnit({ soc_max_frac: Math.max(v, u.soc_min_frac + 0.1) })}
        />
        <Slider id={id("cycles")} label="Cycles per day" value={u.max_cycles_per_day} min={0} max={3} step={0.5} show={(v) => dec1(v)} onChange={(v) => setUnit({ max_cycles_per_day: v })} />
          <SwitchField id={id("sell")} label="Allow selling back" checked={u.allow_sell} onChange={(v) => setUnit({ allow_sell: v })} />
        </div>
      </Disclosure>
    </div>
  );
}
