/** The one symbol picker: index tiles on top, stocks below, and a search that knows company names. */
import { useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ALL_SYMBOLS } from "@/components/option-chain/symbols";
import { cn } from "@/lib/utils";
import { SYMBOL_GROUPS, symbolRank, type SymbolGroup } from "./symbolGroups";

const LABEL = new Map(ALL_SYMBOLS.map((s) => [s.value, s.label]));

export function SymbolCombobox({
  value,
  onChange,
  label,
  id,
  groups = SYMBOL_GROUPS,
  any,
  placeholder = "Choose a symbol",
  footnote,
  marked,
  invalid,
  allowOther,
  keepOpen,
  className,
}: {
  value: string;
  onChange: (symbol: string) => void;
  /** Accessible name. Leave out when `id` is tied to a <label>. */
  label?: string;
  id?: string;
  groups?: readonly SymbolGroup[];
  /** A first choice that is not a symbol, such as "All symbols". */
  any?: { value: string; label: string };
  placeholder?: ReactNode;
  /** Explains the symbols that `marked` puts a star on. */
  footnote?: string;
  marked?: (symbol: string) => boolean;
  invalid?: boolean;
  /** Offer whatever was typed when nothing matches. */
  allowOther?: boolean;
  /** Stay open after a choice, to pick several in a row. */
  keepOpen?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const typed = search.trim().toUpperCase();
  const content = useRef<HTMLDivElement>(null);
  const shown = value && value === any?.value ? any.label : LABEL.get(value) ?? value;
  const list = useMemo(() => {
    const seen = new Set<string>();
    return groups
      .map((g) => ({ label: g.label, symbols: g.symbols.filter((s) => !seen.has(s) && !!seen.add(s)) }))
      .filter((g) => g.symbols.length > 0);
  }, [groups]);

  const pick = (s: string) => {
    onChange(s);
    setSearch("");
    if (!keepOpen) setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={(o) => {
        setOpen(o);
        setSearch("");
      }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-label={label}
          aria-invalid={invalid || undefined}
          className={cn(
            "group/select flex h-9 w-full min-w-0 items-center justify-between gap-1.5 rounded-pill border border-border bg-transparent py-1 pl-3 pr-2.5 text-left text-body font-semibold text-foreground transition-[border-color,box-shadow] duration-fast hover:border-separator-strong focus-visible:border-primary/60 focus-visible:shadow-[0_0_0_3px_hsl(var(--primary)/0.25)] focus-visible:outline-none aria-[invalid=true]:border-bearish [@media(pointer:coarse)]:h-11",
            className,
          )}
        >
          <span className={cn("truncate", !shown && "font-normal text-muted-foreground")}>{shown || placeholder}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-fast group-data-[state=open]/select:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        ref={content}
        align="start"
        aria-label="Choose a symbol"
        className="menu-sheet menu-sheet-tall flex w-[400px] flex-col overflow-hidden p-0"
        onOpenAutoFocus={(e) => {
          // On a touch screen the keyboard would hide half the list, so it waits until the search box is tapped.
          if (window.matchMedia("(pointer: coarse)").matches) {
            e.preventDefault();
            content.current?.focus();
          }
        }}
      >
        <Command label="Search a stock or index" filter={symbolRank} defaultValue={value} className="min-h-0">
          <CommandInput value={search} onValueChange={setSearch} placeholder="Search a stock or index" className="[@media(pointer:coarse)]:h-12 [@media(pointer:coarse)]:text-[16px]" />
          <CommandList className="max-h-[min(380px,calc(var(--radix-popover-content-available-height)-60px))] overscroll-contain p-2 max-sm:max-h-none max-sm:flex-1">
            <CommandEmpty>
              {allowOther && typed ? (
                <button type="button" onClick={() => pick(typed)} className="rounded-pill border border-border px-4 py-2 font-semibold text-primary-ink focus-visible:shadow-focus focus-visible:outline-none [@media(pointer:coarse)]:min-h-11">
                  Use {typed}
                </button>
              ) : (
                "No symbol found. Try another name."
              )}
            </CommandEmpty>
            {any ? (
              <CommandItem value={any.label} onSelect={() => pick(any.value)} className={cn("mb-1 border border-border font-medium [@media(pointer:coarse)]:min-h-11", value === any.value && CHOSEN)}>
                {any.label}
              </CommandItem>
            ) : null}
            {list.map((g) => {
              const tiles = /ind(ex|ices)/i.test(g.label);
              return (
                <CommandGroup key={g.label} heading={g.label} className={cn("[&_[cmdk-group-items]]:grid [&_[cmdk-group-items]]:grid-cols-3", tiles ? "[&_[cmdk-group-items]]:gap-1.5" : "[&_[cmdk-group-items]]:gap-0.5")}>
                  {g.symbols.map((s) => (
                    <CommandItem
                      key={s}
                      value={s}
                      keywords={[LABEL.get(s) ?? s]}
                      onSelect={() => pick(s)}
                      className={cn(
                        "min-w-0 px-2 text-[13px] [@media(pointer:coarse)]:min-h-11",
                        tiles && "justify-center px-1 border border-border text-center font-semibold",
                        value === s && CHOSEN,
                      )}
                    >
                      <span className="truncate">{LABEL.get(s) ?? s}</span>
                      {marked?.(s) ? <span aria-hidden="true" className="ml-0.5 text-muted-foreground">*</span> : null}
                    </CommandItem>
                  ))}
                </CommandGroup>
              );
            })}
          </CommandList>
          {footnote ? <p className="hairline-t shrink-0 px-4 py-2 text-[12px] text-muted-foreground">{footnote}</p> : null}
        </Command>
      </PopoverContent>
    </Popover>
  );
}

const CHOSEN = "border-primary bg-primary font-semibold text-primary-foreground data-[selected=true]:bg-primary data-[selected=true]:text-primary-foreground dark:data-[selected=true]:bg-primary";
