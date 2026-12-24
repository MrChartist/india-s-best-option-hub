import { Select, SelectContent, SelectGroup, SelectHint, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

export interface SelectOption {
  value: string;
  label: string;
  /** Quiet text on the right, such as "5d". */
  hint?: string;
}

// Radix does not allow an empty value, so "" travels as this.
const EMPTY = "__empty";

/** A dropdown from a plain list of options. Pass `label` for its name, or `id` when a <label> already names it. */
export function OptionSelect({
  value,
  onChange,
  options,
  groups,
  label,
  id,
  disabled,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  options?: readonly SelectOption[];
  groups?: ReadonlyArray<{ label: string; options: readonly SelectOption[] }>;
  label?: string;
  id?: string;
  disabled?: boolean;
  className?: string;
}) {
  const item = (o: SelectOption) => (
    <SelectItem key={o.value || EMPTY} value={o.value || EMPTY}>
      {o.label}
      {o.hint ? <SelectHint>{o.hint}</SelectHint> : null}
    </SelectItem>
  );
  return (
    <Select value={value || EMPTY} onValueChange={(v) => onChange(v === EMPTY ? "" : v)} disabled={disabled}>
      <SelectTrigger id={id} aria-label={label} className={cn("min-w-0 [@media(pointer:coarse)]:h-11", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options?.map(item)}
        {groups?.map((g) => (
          <SelectGroup key={g.label}>
            <SelectLabel>{g.label}</SelectLabel>
            {g.options.map(item)}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}
