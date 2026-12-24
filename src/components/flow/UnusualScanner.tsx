import { useMemo, useState } from "react";
import { ChevronDown, Flame, Plus, SlidersHorizontal } from "lucide-react";
import { Chip, Picker } from "@/components/analytics/Controls";
import { usePhone } from "@/components/analytics/usePhone";
import { Segmented } from "@/components/strategy/Segmented";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CONTRACT_SPECS, formatDateIST, formatNumberIN, formatStrike } from "@/lib/options";
import { DASH } from "@/lib/options/format";
import {
  DEFAULT_UNUSUAL_THRESHOLDS,
  UNUSUAL_PRESETS,
  applyPreset,
  isIndexUnderlying,
  unusual,
  type FeedEntry,
  type UnusualFlag,
  type UnusualPresetId,
  type UnusualContract,
  type UnusualThresholds,
} from "@/lib/flow";
import { cn } from "@/lib/utils";
import { EmptyState, HelpTip, ModeBadge, Panel } from "./FlowUi";
import { fmtRs, signClass } from "./format";
import { useUnusualHistory } from "./useFlow";

const FLAG_LABEL: Record<UnusualFlag, { text: string; title: string }> = {
  VOL_OI: { text: "Vol > OI", title: "Volume / OI at or above the threshold" },
  VOL_SPIKE: { text: "Vol spike", title: "Volume at or above the multiple of its 5-day average at this time of day" },
  BIG_PREMIUM: { text: "Big premium", title: "Premium traded above the threshold" },
};

function FlagBadges({ c }: { c: UnusualContract }) {
  return (
    <>
      {c.flags.map((f) => (
        <Badge
          key={f}
          variant={f === "BIG_PREMIUM" ? "default" : f === "VOL_SPIKE" ? "warning" : "info"}
          title={FLAG_LABEL[f].title}
        >
          {FLAG_LABEL[f].text}
        </Badge>
      ))}
    </>
  );
}

const volOiText = (c: UnusualContract) =>
  Number.isFinite(c.volOi) ? formatNumberIN(c.volOi, 2, { minDecimals: 2 }) : "New";

/** Phone card: contract and premium, then signals and volume; tap for the rest. */
function UnusualCard({ c }: { c: UnusualContract }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="border-t border-separator first:border-t-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-11 w-full items-center gap-2 px-3.5 py-2.5 text-left focus-visible:shadow-focus focus-visible:outline-none"
      >
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate">
              <span className="font-semibold tabular-nums">{formatStrike(c.strike)}</span>{" "}
              <span className={c.type === "CE" ? "text-bullish" : "text-bearish"}>{c.type}</span>
              <span className="ml-1.5 text-muted-foreground">{c.dte === 0 ? "0DTE" : `${c.dte}d`}</span>
            </span>
            <span className="shrink-0 font-num font-bold tabular-nums">{fmtRs(c.premium)}</span>
          </span>
          <span className="block truncate text-[13px] leading-5 tabular-nums text-muted-foreground">
            {c.flags.map((f) => FLAG_LABEL[f].text).join(" · ")} · Vol {formatNumberIN(c.volume)} · Vol/OI{" "}
            {volOiText(c)}
          </span>
        </span>
        <ChevronDown
          className={cn(
            "h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-fast",
            open && "rotate-180",
          )}
          aria-hidden="true"
        />
      </button>
      {open ? (
        <div className="space-y-2 px-3.5 pb-3 text-[13px]">
          <div className="flex flex-wrap items-center gap-1">
            <FlagBadges c={c} />
            <span className="ml-1 text-micro text-muted-foreground">{c.moneyness}</span>
          </div>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 tabular-nums">
            <dt className="text-muted-foreground">OI</dt>
            <dd className="text-right">{formatNumberIN(c.oi)}</dd>
            <dt className="text-muted-foreground">× avg</dt>
            <dd className="text-right">
              {c.volMultiple !== undefined ? `${formatNumberIN(c.volMultiple, 1, { minDecimals: 1 })}×` : DASH}
            </dd>
            <dt className="text-muted-foreground">LTP</dt>
            <dd className="text-right">{formatNumberIN(c.ltp, 2)}</dd>
            <dt className="text-muted-foreground">OI chg</dt>
            <dd className={cn("text-right", signClass(c.oiChange))}>
              {c.oiChange > 0 ? "+" : ""}
              {formatNumberIN(c.oiChange)}
            </dd>
          </dl>
        </div>
      ) : null}
    </li>
  );
}

interface UnusualScannerProps {
  feeds: Record<string, FeedEntry>;
  /** Called when the user wants to scan another underlying (the page starts polling it). */
  onAddSymbol?: (symbol: string) => void;
  extraSymbols?: string[];
}

function ThresholdEditor({ value, onChange }: { value: UnusualThresholds; onChange: (t: UnusualThresholds) => void }) {
  const field = (k: keyof UnusualThresholds, label: string, step: number, help: string) => (
    <div className="space-y-1">
      <Label htmlFor={`thr-${k}`} className="text-body-sm">
        {label}
      </Label>
      <Input
        id={`thr-${k}`}
        type="number"
        inputMode="decimal"
        min={0}
        step={step}
        value={value[k]}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n) && n >= 0) onChange({ ...value, [k]: n });
        }}
        className="tabular-nums"
        aria-describedby={`thr-${k}-help`}
      />
      <p id={`thr-${k}-help`} className="text-micro text-muted-foreground">
        {help}
      </p>
    </div>
  );
  return (
    <div className="grid gap-3">
      {field("volOi", "Volume / OI at least", 0.05, "Default 1.25")}
      {field("volMultiple", "Volume × 5-day average at least", 0.5, "Default 3")}
      {field("minPremiumIndex", "Premium, index options (₹)", 100000, "Default ₹10 lakh")}
      {field("minPremiumStock", "Premium, stock options (₹)", 50000, "Default ₹2 lakh")}
      {field("minVolume", "Ignore below (contracts)", 10, "Default 50")}
      <Button variant="ghost" size="sm" onClick={() => onChange(DEFAULT_UNUSUAL_THRESHOLDS)}>
        Reset to defaults
      </Button>
    </div>
  );
}

const STOCK_CHOICES = Object.values(CONTRACT_SPECS)
  .map((s) => s.symbol)
  .sort();

/** Unusual options activity for one underlying, with presets and editable thresholds. */
export function UnusualScanner({ feeds, onAddSymbol, extraSymbols = [] }: UnusualScannerProps) {
  const isMobile = usePhone();
  const symbols = Object.keys(feeds);
  const [picked, setPicked] = useState<string>("");
  const symbol = picked && feeds[picked] ? picked : (symbols[0] ?? "");
  const feed = symbol ? feeds[symbol] : undefined;
  const [shown, setShown] = useState(20);
  const [preset, setPreset] = useState<UnusualPresetId>("all");
  const [thresholds, setThresholds] = useState<UnusualThresholds>(DEFAULT_UNUSUAL_THRESHOLDS);
  const isSample = feed?.mode === "sample";
  const history = useUnusualHistory(symbol, feed?.expiry ?? "", !!feed && !isSample);
  const hist = history.data;

  const all = useMemo(
    () =>
      feed
        ? unusual(
            {
              symbol: feed.symbol,
              expiry: feed.expiry,
              spot: feed.spot,
              lotSize: feed.lotSize,
              chain: feed.chain,
              ts: feed.asOf,
            },
            hist,
            thresholds,
          )
        : [],
    [feed, hist, thresholds],
  );
  const list = useMemo(() => applyPreset(all, preset), [all, preset]);
  const counts = useMemo(
    () => Object.fromEntries(UNUSUAL_PRESETS.map((p) => [p.id, applyPreset(all, p.id).length])),
    [all],
  );

  const histNote = isSample
    ? "Volume-spike check is off for sample data."
    : history.isLoading
      ? "Reading recorded history…"
      : hist && hist.days > 0
        ? `5-day average from ${hist.days} recorded session${hist.days === 1 ? "" : "s"} at this time of day.`
        : "Volume-spike check needs recorded snapshots from earlier sessions (keep the app open during market hours to build them).";

  return (
    <Panel
      title="Unusual activity"
      icon={Flame}
      tone="orange"
      about={`Vol/OI ≥ ${thresholds.volOi}, volume ≥ ${thresholds.volMultiple}× 5-day average, premium ≥ ${fmtRs(feed && isIndexUnderlying(feed.symbol) ? thresholds.minPremiumIndex : thresholds.minPremiumStock)}`}
      actions={
        <>
          {feed ? <ModeBadge mode={feed.mode} asOf={feed.asOf} reason={feed.reason} /> : null}
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" size="pill">
                <SlidersHorizontal aria-hidden="true" /> Thresholds
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-72">
              <ThresholdEditor value={thresholds} onChange={setThresholds} />
            </PopoverContent>
          </Popover>
        </>
      }
    >
      <div className="space-y-4">
        {isMobile ? (
          <div className="grid gap-2">
            <Picker
              label="Underlying"
              value={symbol}
              onChange={(v) => {
                if (!symbols.includes(v)) onAddSymbol?.(v);
                setPicked(v);
              }}
              groups={[
                { label: "Following", options: symbols.map((s) => ({ value: s, label: s })) },
                ...(onAddSymbol ? [{ label: "Add another", options: STOCK_CHOICES.filter((s) => !symbols.includes(s) && !extraSymbols.includes(s)).map((s) => ({ value: s, label: s })) }] : []),
              ]}
            />
            <Picker label="Scanner preset" value={preset} onChange={(v) => setPreset(v as UnusualPresetId)} options={UNUSUAL_PRESETS.map((p) => ({ value: p.id, label: `${p.label} (${counts[p.id] ?? 0})` }))} />
          </div>
        ) : (
          <>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            ariaLabel="Underlying"
            size="md"
            value={symbol}
            onChange={setPicked}
            options={symbols.map((s) => ({ value: s, label: s }))}
          />
          {onAddSymbol ? (
            <Select
              value=""
              onValueChange={(v) => {
                if (!v) return;
                onAddSymbol(v);
                setPicked(v);
              }}
            >
              <SelectTrigger className="w-[170px]" aria-label="Scan another underlying">
                <span className="inline-flex items-center gap-1 text-muted-foreground">
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <SelectValue placeholder="Add underlying" />
                </span>
              </SelectTrigger>
              <SelectContent>
                {STOCK_CHOICES.filter((s) => !symbols.includes(s) && !extraSymbols.includes(s)).map((s) => (
                  <SelectItem key={s} value={s}>
                    {s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
        </div>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Scanner preset">
              {UNUSUAL_PRESETS.map((p) => (
                <Chip key={p.id} on={p.id === preset} role="radio" aria-checked={p.id === preset} onClick={() => setPreset(p.id)} title={p.description}>
                  {p.label} <span className="font-num font-semibold tabular-nums">{counts[p.id] ?? 0}</span>
                </Chip>
              ))}
            </div>
          </>
        )}
        <p className="text-[14px] leading-5">
          {UNUSUAL_PRESETS.find((p) => p.id === preset)?.description}
          {preset !== "all" ? <span className="text-muted-foreground"> Educational, not advice.</span> : null}
        </p>

        <p className="flex items-start gap-1.5 text-[13px] text-muted-foreground">
          <HelpTip text="Volume and OI are cumulative for the day, in contracts. Price change uses the feed's change vs previous close when available; presets that need it ignore that condition when it is missing." />
          {histNote}
        </p>

        {!feed ? (
          <EmptyState title="Loading chains">Waiting for the first option-chain poll.</EmptyState>
        ) : list.length === 0 ? (
          <EmptyState title="Nothing unusual right now">
            No {symbol} contract for {formatDateIST(feed.expiry)} trips the{" "}
            {preset === "all" ? "" : `"${UNUSUAL_PRESETS.find((p) => p.id === preset)?.label}" `}thresholds. Try another
            preset or loosen the thresholds.
          </EmptyState>
        ) : isMobile ? (
          <ul
            className="-mx-3.5 border-y border-border"
            aria-label={`Unusual ${symbol} options for ${formatDateIST(feed.expiry)}`}
          >
            {list.slice(0, shown).map((c) => (
              <UnusualCard key={c.key} c={c} />
            ))}
          </ul>
        ) : (
          <div className="-mx-5 border-y border-border">
            <Table className="min-w-[820px] [&_td]:py-1">
              <caption className="sr-only">
                Unusual {symbol} options for {formatDateIST(feed.expiry)}
              </caption>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Contract</TableHead>
                  <TableHead scope="col">Signals</TableHead>
                  <TableHead scope="col" className="text-right">
                    Volume
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    OI
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    Vol/OI
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    × avg
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    Premium
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    LTP
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    OI chg
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.slice(0, 60).map((c) => (
                  <TableRow key={c.key}>
                    <TableCell className="whitespace-nowrap">
                      <span className="font-semibold tabular-nums">{formatStrike(c.strike)}</span>{" "}
                      <span className={c.type === "CE" ? "text-bullish" : "text-bearish"}>{c.type}</span>
                      <span className="ml-1.5 text-micro text-muted-foreground">{c.moneyness}</span>
                      <span className="ml-1.5 text-muted-foreground">{c.dte === 0 ? "0DTE" : `${c.dte}d`}</span>
                    </TableCell>
                    <TableCell>
                      <span className="flex flex-wrap gap-1">
                        <FlagBadges c={c} />
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatNumberIN(c.volume)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatNumberIN(c.oi)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {Number.isFinite(c.volOi) ? c.volOi.toFixed(2) : "New"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {c.volMultiple !== undefined ? `${c.volMultiple.toFixed(1)}×` : "—"}
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{fmtRs(c.premium)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatNumberIN(c.ltp, 2)}
                      {c.priceChange !== undefined ? (
                        <span className={cn("ml-1", signClass(c.priceChange))}>
                          {c.priceChange > 0 ? "▲" : c.priceChange < 0 ? "▼" : ""}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className={cn("text-right tabular-nums", signClass(c.oiChange))}>
                      {c.oiChange > 0 ? "+" : ""}
                      {formatNumberIN(c.oiChange)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {isMobile && list.length > shown ? (
          <Button variant="outline" className="h-11 w-full rounded-pill" onClick={() => setShown(60)}>
            Show {Math.min(60, list.length)} contracts
          </Button>
        ) : null}
        {list.length > 60 && (!isMobile || shown === 60) ? (
          <p className="text-body-sm text-muted-foreground">Showing the top 60 of {list.length} by score.</p>
        ) : null}
      </div>
    </Panel>
  );
}
