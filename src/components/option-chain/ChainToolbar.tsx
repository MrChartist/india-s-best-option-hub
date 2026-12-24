import { useState, type ReactNode } from "react";
import { BarChart3, Crosshair, Download, FileDown, Keyboard, Loader2, PanelRight, RefreshCw, ShoppingBasket, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectHint, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { ExpiryDate } from "@/lib/mockData";
import { formatDateIST } from "@/lib/options";
import { STRIKE_RANGES, type StrikeRange } from "./chainModel";
import { ColumnPicker } from "./ColumnPicker";
import type { ChainDensity, ChainViewMode, ColumnPrefs } from "./preferences";
import { SymbolSearch } from "./SymbolSearch";

const EXPIRY_PLACEHOLDERS = ["expiry-1", "expiry-2", "expiry-3", "expiry-4"];

export type { ChainViewMode } from "./preferences";

export interface ChainToolbarProps {
  symbol: string;
  onSymbol: (s: string) => void;
  viewMode: ChainViewMode;
  onViewMode: (v: ChainViewMode) => void;
  expiries: ExpiryDate[];
  /** First load in flight: show chip placeholders in the (still empty) expiry row. */
  expiriesLoading?: boolean;
  expiry: string;
  onExpiry: (e: string) => void;
  range: StrikeRange;
  onRange: (r: StrikeRange) => void;
  deltaView: boolean;
  onDeltaView: (v: boolean) => void;
  columnPrefs: ColumnPrefs;
  onColumnPrefs: (p: ColumnPrefs) => void;
  basketCount: number;
  onOpenBasket: () => void;
  onRefresh: () => void;
  isFetching: boolean;
  onCentreATM: () => void;
  showChart: boolean;
  onToggleChart: () => void;
  onDownloadCSV: () => void;
  onDownloadSnapshot: (expiry: string) => void;
  snapshotBusy: string | null;
  /** Strike inspector (wide screens only). Omit both to hide the toggle. */
  showInspector?: boolean;
  onToggleInspector?: () => void;
  /** Row height (comfortable / compact), set in the column picker. */
  density?: ChainDensity;
  onDensity?: (d: ChainDensity) => void;
  /** Phone layout: "Customise columns" opens as a bottom sheet with switches. */
  phone?: boolean;
}

const SHORTCUTS: Array<[string, string]> = [
  ["R", "Refresh the chain"],
  ["J / K or ↓ / ↑", "Move between strikes"],
  ["← / →", "Switch CE / PE side"],
  ["A", "Add the focused CE (buy) to the basket"],
  ["Shift + A", "Add the focused PE (buy)"],
  ["B / S", "Buy / sell the focused side"],
  ["G", "Jump to ATM"],
  ["Esc", "Clear focus"],
];

/** Round icon button inside a capsule group: no bezel until hovered, an ink wash while on. */
function IconAction({ label, onClick, children, active, disabled, className }: { label: string; onClick: () => void; children: ReactNode; active?: boolean; disabled?: boolean; className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={cn(ICON_BTN, active && "bg-foreground/[0.07] text-foreground", className)}
          onClick={onClick}
          aria-label={label}
          aria-pressed={active}
          disabled={disabled}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Icon buttons share one hairline capsule, so the toolbar reads as a few groups, not a row of glyphs. */
const ICON_GROUP = "inline-flex items-center gap-0.5 rounded-pill border border-border p-0.5";
const ICON_BTN = "h-8 w-8 rounded-full text-muted-foreground hover:text-foreground [&_svg]:h-4 [&_svg]:w-4";
const MENU_ROW =
  "flex h-8 w-full items-center justify-between gap-2 rounded-[8px] px-2 text-left text-[13px] transition-colors duration-fast hover:bg-foreground/[0.05] focus-visible:bg-foreground/[0.05] focus-visible:outline-none disabled:opacity-50";

function ViewToggle(p: ChainToolbarProps) {
  return (
    <ToggleGroup type="single" value={p.viewMode} onValueChange={(v) => v && p.onViewMode(v as ChainViewMode)} aria-label="View">
      <ToggleGroupItem value="expiration">By expiry</ToggleGroupItem>
      <ToggleGroupItem value="strike">By strike</ToggleGroupItem>
    </ToggleGroup>
  );
}

function RangeToggle(p: ChainToolbarProps) {
  return (
    <ToggleGroup type="single" size="sm" value={String(p.range)} onValueChange={(v) => v && p.onRange(v === "all" ? "all" : (Number(v) as StrikeRange))} aria-label="Strike range around ATM">
      {STRIKE_RANGES.map((r) => (
        <ToggleGroupItem key={String(r)} value={String(r)} size="sm" className="tabular-nums">
          {r === "all" ? "All" : `±${r}`}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function DeltaToggle(p: ChainToolbarProps) {
  return (
    <div className="flex items-center gap-2">
      <Switch id="delta-view" checked={p.deltaView} onCheckedChange={p.onDeltaView} aria-describedby="delta-view-hint" />
      <Label htmlFor="delta-view" className="cursor-pointer text-[13px] font-normal">Delta view</Label>
      <span id="delta-view-hint" className="sr-only">Highlights the strikes nearest 16 and 30 delta on each side</span>
    </div>
  );
}

function DownloadMenu(p: ChainToolbarProps) {
  return (
    <>
      <button type="button" onClick={p.onDownloadCSV} className={MENU_ROW}>
        <span>This chain, as shown</span>
        <Download className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
      </button>
      <div className="my-1 h-px bg-border" />
      <p className="px-2 pb-0.5 pt-1 text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground">Expiry snapshot</p>
      <p className="px-2 pb-1.5 text-[12px] leading-4 text-muted-foreground">The full chain for one expiry, with derived IV, Greeks and probabilities.</p>
      <div className="max-h-64 overflow-y-auto">
        {p.expiries.length === 0 && <p className="px-2 py-1 text-[12px] text-muted-foreground">No expiries loaded yet.</p>}
        {p.expiries.map((e) => (
          <button key={e.value} type="button" onClick={() => p.onDownloadSnapshot(e.value)} disabled={p.snapshotBusy !== null} className={MENU_ROW}>
            <span className="tabular-nums">
              {formatDateIST(e.value)} <span className="text-muted-foreground">{e.daysToExpiry}d</span>
            </span>
            {p.snapshotBusy === e.value ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />}
          </button>
        ))}
      </div>
    </>
  );
}

function BasketButton(p: ChainToolbarProps) {
  return (
    <Button variant={p.basketCount > 0 ? "default" : "outline"} onClick={p.onOpenBasket} className="rounded-pill">
      <ShoppingBasket aria-hidden="true" />
      <span className="max-sm:sr-only">Basket</span>
      <span className={cn("min-w-[18px] rounded-pill px-1.5 text-center text-[11px] font-semibold leading-4 tabular-nums", p.basketCount > 0 ? "bg-primary-foreground/20" : "bg-foreground/[0.07] text-muted-foreground")}>{p.basketCount}</span>
      <span className="sr-only">legs, open basket</span>
    </Button>
  );
}

/** Phones: everything that is set once and left alone lives in one sheet, so the chain starts higher. */
function PhoneOptions(p: ChainToolbarProps) {
  const [open, setOpen] = useState(false);
  const row = "flex min-h-11 items-center justify-between gap-3";
  const run = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="outline" size="icon" className="h-11 w-11 shrink-0 rounded-full" aria-label="Chain options">
          <SlidersHorizontal aria-hidden="true" />
        </Button>
      </SheetTrigger>
      <SheetContent side="bottom" className="max-h-[88dvh] space-y-3 overflow-y-auto rounded-t-[22px] p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        <SheetHeader className="text-left">
          <SheetTitle>Chain options</SheetTitle>
          <SheetDescription>Saved on this device.</SheetDescription>
        </SheetHeader>
        <div className={row}>
          <span>Columns</span>
          <span className="[&_button]:border [&_button]:border-border [&_button]:h-11 [&_button]:px-4 [&_span]:!inline">
            <ColumnPicker prefs={p.columnPrefs} onChange={p.onColumnPrefs} density={p.density} onDensity={p.onDensity} asSheet />
          </span>
        </div>
        <div className={row}>
          <span>View</span>
          <ViewToggle {...p} />
        </div>
        {p.viewMode === "expiration" ? (
          <>
            <div className="space-y-1.5">
              <p>Strikes each side of spot</p>
              <RangeToggle {...p} />
            </div>
            <DeltaToggle {...p} />
          </>
        ) : null}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" className="h-11" onClick={run(p.onToggleChart)}>
            <BarChart3 aria-hidden="true" /> {p.showChart ? "Hide chart" : "Price chart"}
          </Button>
          <Button variant="outline" className="h-11" onClick={run(p.onCentreATM)}>
            <Crosshair aria-hidden="true" /> Go to spot
          </Button>
        </div>
        <details className="rounded-[14px] border border-border">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-3 font-medium focus-visible:shadow-focus focus-visible:outline-none">
            <Download className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Download (CSV)
          </summary>
          <div className="px-1.5 pb-1.5 [&_button]:min-h-11">
            <DownloadMenu {...p} />
          </div>
        </details>
      </SheetContent>
    </Sheet>
  );
}

export function ChainToolbar(p: ChainToolbarProps) {
  const pills = p.expiries.slice(0, 6);
  const more = p.expiries.slice(6);
  return (
    <div className="space-y-2.5 sm:space-y-3">
      {p.phone ? (
        <div className="context-bar">
          <div className="min-w-0 flex-1 [&>button]:h-11 [&>button]:w-full">
            <SymbolSearch value={p.symbol} onSelect={p.onSymbol} />
          </div>
          <PhoneOptions {...p} />
          {p.basketCount > 0 ? <BasketButton {...p} /> : null}
        </div>
      ) : (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <SymbolSearch value={p.symbol} onSelect={p.onSymbol} />
          <ViewToggle {...p} />
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <div className={ICON_GROUP} role="group" aria-label="Chain view">
            <IconAction label="Refresh (R)" onClick={p.onRefresh}>
              <RefreshCw className={cn(p.isFetching && "animate-spin")} />
            </IconAction>
            <IconAction label="Centre on ATM (G)" onClick={p.onCentreATM}>
              <Crosshair />
            </IconAction>
            <IconAction label="Price chart" onClick={p.onToggleChart} active={p.showChart}>
              <BarChart3 />
            </IconAction>
            {p.onToggleInspector && p.viewMode === "expiration" ? (
              <IconAction label="Strike inspector" onClick={p.onToggleInspector} active={p.showInspector} className="hidden lg:inline-flex">
                <PanelRight />
              </IconAction>
            ) : null}
          </div>

          <div className={ICON_GROUP} role="group" aria-label="Export and help">
            <Popover>
              <Tooltip>
                <TooltipTrigger asChild>
                  <PopoverTrigger asChild>
                    <Button variant="ghost" size="icon" className={ICON_BTN} aria-label="Download (CSV)">
                      <Download />
                    </Button>
                  </PopoverTrigger>
                </TooltipTrigger>
                <TooltipContent>Download (CSV)</TooltipContent>
              </Tooltip>
              <PopoverContent className="menu-sheet w-64 p-1.5" align="end">
                <DownloadMenu {...p} />
              </PopoverContent>
            </Popover>
            <Popover>
              <Tooltip>
                <TooltipTrigger asChild>
                  <PopoverTrigger asChild>
                    <Button variant="ghost" size="icon" className={cn(ICON_BTN, "max-sm:hidden")} aria-label="Keyboard shortcuts">
                      <Keyboard />
                    </Button>
                  </PopoverTrigger>
                </TooltipTrigger>
                <TooltipContent>Keyboard shortcuts</TooltipContent>
              </Tooltip>
              <PopoverContent className="menu-sheet w-72 p-3" align="end">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground">Keyboard shortcuts</p>
                <dl className="space-y-1.5 text-[13px]">
                  {SHORTCUTS.map(([k, d]) => (
                    <div key={k} className="flex items-center justify-between gap-3">
                      <dt className="text-foreground/85">{d}</dt>
                      <dd>
                        <kbd className="rounded-pill border border-border px-1.5 py-0.5 font-sans text-[11px] tabular-nums text-muted-foreground">{k}</kbd>
                      </dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-2.5 text-[12px] leading-4 text-muted-foreground">Click a row to focus it. Arrow keys only move while a row is focused.</p>
              </PopoverContent>
            </Popover>
            <ColumnPicker prefs={p.columnPrefs} onChange={p.onColumnPrefs} density={p.density} onDensity={p.onDensity} />
          </div>

          <BasketButton {...p} />
        </div>
      </div>
      )}

      {p.viewMode === "expiration" && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 max-w-full items-center gap-2">
            {/* Expiry chips: hairline capsules, the selected one filled. */}
            <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="radiogroup" aria-label="Expiry" aria-busy={p.expiriesLoading && p.expiries.length === 0}>
              {/* Until expiries load, chip-sized placeholders hold the row's width and height so the
                  strike-range row does not wrap under it later and push the chain down. */}
              {p.expiriesLoading &&
                p.expiries.length === 0 &&
                EXPIRY_PLACEHOLDERS.map((id) => <Skeleton key={id} aria-hidden="true" className="h-8 w-[84px] shrink-0 rounded-pill [@media(pointer:coarse)]:h-11" />)}
              {pills.map((e) => {
                const sel = p.expiry === e.value;
                const label = formatDateIST(e.value).replace(/ \d{4}$/, "");
                return (
                  <button
                    key={e.value}
                    type="button"
                    role="radio"
                    aria-checked={sel}
                    onClick={() => p.onExpiry(e.value)}
                    className={cn(
                      "flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-pill border px-3 text-[13px] [@media(pointer:coarse)]:h-11 font-medium transition-[background-color,border-color,color] duration-fast focus-visible:shadow-focus focus-visible:outline-none",
                      sel ? "border-primary bg-primary text-primary-foreground shadow-[0_4px_14px_-4px_hsl(var(--primary)/0.6)]" : "border-border text-foreground hover:border-foreground/30 hover:bg-foreground/[0.03]",
                    )}
                  >
                    <span>{label}</span>
                    <span className={cn("text-[11px] font-normal tabular-nums", sel ? "text-primary-foreground" : "text-muted-foreground")}>{e.daysToExpiry}d</span>
                  </button>
                );
              })}
            </div>
            {more.length > 0 && (
              <Select value={more.some((e) => e.value === p.expiry) ? p.expiry : ""} onValueChange={p.onExpiry}>
                <SelectTrigger className="h-8 w-[124px] shrink-0 rounded-pill [@media(pointer:coarse)]:h-11" aria-label="More expiries">
                  <SelectValue placeholder="More…" />
                </SelectTrigger>
                <SelectContent>
                  {more.map((e) => (
                    <SelectItem key={e.value} value={e.value}>
                      {formatDateIST(e.value)}<SelectHint>{e.daysToExpiry}d</SelectHint>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          {p.phone ? null : (
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="text-[13px] text-muted-foreground">Strikes</span>
              <RangeToggle {...p} />
            </div>
            <DeltaToggle {...p} />
          </div>
          )}
        </div>
      )}
    </div>
  );
}
