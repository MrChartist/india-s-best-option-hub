/**
 * Small settings popover for one widget, built from the widget's settings schema in
 * src/lib/dashboards/catalog.ts: a custom title, then symbol, expiry, rows, options, text or pages.
 * Values are validated with the same rules as storage before they are saved.
 */
import { SymbolCombobox } from "@/components/symbols/SymbolCombobox";
import { groupSymbols } from "@/components/symbols/symbolGroups";
import { OptionSelect } from "@/components/ui/option-select";
import { useId, useMemo, useState, type ReactNode } from "react";
import { Settings2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { buildUniverse } from "@/components/dashboard/watchlistModel";
import { useExpiryList } from "@/hooks/useMarketData";
import { INDEX_SYMBOLS, MAX_WIDGET_TITLE, sanitizeSettings, widgetDef, type BoardWidget, type SettingField, type WidgetSettings } from "@/lib/dashboards";
import { formatDateIST } from "@/lib/options";
import { ROUTES } from "@/lib/routes";
import { iconButtonClass } from "./styles";


const LINKABLE = ROUTES.filter((r) => r.path !== "/" && !r.path.includes(":"));

interface Props {
  widget: BoardWidget;
  title: string;
  onSettings: (patch: WidgetSettings) => void;
  onRename: (title: string) => void;
}

export function WidgetSettingsPopover({ widget, title, onSettings, onRename }: Props) {
  const def = widgetDef(widget.type);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={iconButtonClass} aria-label={`Settings for ${title}`} title="Widget settings">
          <Settings2 className="h-4 w-4" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[min(70vh,560px)] w-[300px] max-w-[calc(100vw-2rem)] space-y-3 overflow-y-auto p-3">
        <p className="text-headline">{def.title} settings</p>
        <TitleField widget={widget} placeholder={def.title} onRename={onRename} />
        {def.settings.map((f) => (
          <SettingInput key={f.key} field={f} widget={widget} onSettings={onSettings} />
        ))}
        {def.settings.length === 0 ? <p className="text-body-sm text-muted-foreground">This widget has no other settings.</p> : null}
      </PopoverContent>
    </Popover>
  );
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-label text-muted-foreground">
        {label}
      </label>
      {children}
      {hint ? <p className="text-body-sm text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function TitleField({ widget, placeholder, onRename }: { widget: BoardWidget; placeholder: string; onRename: (t: string) => void }) {
  const id = useId();
  const [value, setValue] = useState(widget.title ?? "");
  const commit = () => {
    if (value.trim() !== (widget.title ?? "")) onRename(value);
  };
  return (
    <Field id={id} label="Title">
      <Input id={id} value={value} maxLength={MAX_WIDGET_TITLE} placeholder={placeholder} onChange={(e) => setValue(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
    </Field>
  );
}

/** Validate one changed value with the storage rules, then save it. */
function useSave(widget: BoardWidget, onSettings: (p: WidgetSettings) => void) {
  return (key: string, value: unknown) => {
    const clean = sanitizeSettings(widget.type, { ...widget.settings, [key]: value });
    if (JSON.stringify(clean[key]) !== JSON.stringify(widget.settings[key])) onSettings({ [key]: clean[key] });
  };
}

function SettingInput({ field, widget, onSettings }: { field: SettingField; widget: BoardWidget; onSettings: (p: WidgetSettings) => void }) {
  const id = useId();
  const save = useSave(widget, onSettings);
  const value = widget.settings[field.key];
  switch (field.kind) {
    case "symbol":
      return <SymbolInput id={id} field={field} value={typeof value === "string" ? value : field.default} onCommit={(v) => save(field.key, v)} />;
    case "expiry":
      return <ExpiryInput id={id} label={field.label} hint={field.hint} symbol={String(widget.settings[field.symbolKey] ?? "NIFTY")} value={typeof value === "string" ? value : ""} onChange={(v) => save(field.key, v)} />;
    case "number":
      return (
        <Field id={id} label={field.label} hint={`${field.min} to ${field.max}`}>
          <Input id={id} type="number" inputMode="numeric" min={field.min} max={field.max} defaultValue={typeof value === "number" ? value : field.default} onBlur={(e) => save(field.key, e.target.value)} onKeyDown={(e) => e.key === "Enter" && save(field.key, (e.target as HTMLInputElement).value)} className="w-28" />
        </Field>
      );
    case "select":
      return (
        <Field id={id} label={field.label}>
          <OptionSelect id={id} value={typeof value === "string" ? value : field.default} onChange={(v) => save(field.key, v)} options={field.options} />
        </Field>
      );
    case "text":
      return (
        <Field id={id} label={field.label} hint="Plain text. Saved when you leave the box.">
          <Textarea id={id} rows={5} maxLength={field.maxLength} defaultValue={typeof value === "string" ? value : ""} onBlur={(e) => save(field.key, e.target.value)} />
        </Field>
      );
    case "links":
      return <LinksInput label={field.label} max={field.max} value={Array.isArray(value) ? value : []} onChange={(v) => save(field.key, v)} />;
  }
}

function SymbolInput({ id, field, value, onCommit }: { id: string; field: Extract<SettingField, { kind: "symbol" }>; value: string; onCommit: (v: string) => void }) {
  const groups = useMemo(() => groupSymbols(field.indicesOnly ? [...INDEX_SYMBOLS] : Array.from(buildUniverse()).sort()), [field.indicesOnly]);
  return (
    <Field id={id} label={field.label}>
      <SymbolCombobox id={id} value={value} onChange={(s) => s !== value && onCommit(s)} groups={groups} />
    </Field>
  );
}

function ExpiryInput({ id, label, hint, symbol, value, onChange }: { id: string; label: string; hint?: string; symbol: string; value: string; onChange: (v: string) => void }) {
  const q = useExpiryList(symbol);
  const list = q.data?.expiries ?? [];
  const known = !value || list.some((e) => e.value === value);
  return (
    <Field id={id} label={label} hint={hint}>
      <OptionSelect
        id={id}
        value={value}
        onChange={onChange}
        options={[{ value: "", label: "Nearest" }, ...(known ? [] : [{ value, label: formatDateIST(value) }]), ...list.slice(0, 8).map((e) => ({ value: e.value, label: formatDateIST(e.value), hint: `${e.daysToExpiry}d` }))]}
      />
    </Field>
  );
}

function LinksInput({ label, max, value, onChange }: { label: string; max: number; value: string[]; onChange: (v: string[]) => void }) {
  const id = useId();
  const full = value.length >= max;
  return (
    <fieldset className="space-y-1">
      <legend className="text-label text-muted-foreground">
        {label} ({value.length} of {max})
      </legend>
      <ul className="max-h-56 space-y-0.5 overflow-y-auto">
        {LINKABLE.map((r) => {
          const on = value.includes(r.path);
          const cid = `${id}-${r.path}`;
          return (
            <li key={r.path} className="flex min-h-[32px] items-center gap-2">
              <input id={cid} type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={on} disabled={!on && full} onChange={() => onChange(on ? value.filter((p) => p !== r.path) : [...value, r.path])} />
              <label htmlFor={cid} className="cursor-pointer text-body">
                {r.navLabel}
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
