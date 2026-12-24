import type { ReactNode } from "react";
import { DASH, formatDateIST, formatNumberIN, formatPct, formatPoints, formatStrike } from "@/lib/options";
import { regimeHeadline, type Known, type Regime } from "@/lib/ideas";
import { cn } from "@/lib/utils";
import { SectionRegion, SectionToggle } from "@/components/ui/section-toggle";

type Tone = "bullish" | "bearish" | "warning" | "info" | "neutral";

const TONE: Record<Tone, string> = {
  bullish: "text-bullish",
  bearish: "text-bearish",
  warning: "text-warning",
  info: "text-info",
  neutral: "text-muted-foreground",
};

interface TileProps {
  label: string;
  signal: Known<unknown>;
  value: ReactNode;
  qualifier?: { text: string; tone: Tone };
  detail?: ReactNode;
}

function Tile({ label, signal, value, qualifier, detail }: TileProps) {
  const ok = signal.value !== null;
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-[14px] border border-border p-3 sm:p-4" data-testid="signal-tile">
      <div className="flex min-h-6 items-center justify-between gap-2">
        <p className="text-label text-muted-foreground">{label}</p>
        {ok && qualifier ? <span className={cn("text-[12px] font-semibold", TONE[qualifier.tone])}>{qualifier.text}</span> : null}
      </div>
      <p className="font-num text-num-lg tabular-nums text-foreground">{ok ? value : DASH}</p>
      {ok ? detail ? <p className="text-body-sm text-muted-foreground">{detail}</p> : null : <p className="text-body-sm text-muted-foreground">{signal.reason}</p>}
      <p className="mt-auto pt-1 text-micro text-muted-foreground">Source: {signal.source}</p>
    </div>
  );
}

const LEVEL_TONE = { high: "warning", normal: "neutral", low: "info" } as const;
const TREND_TONE = { up: "bullish", down: "bearish", range: "neutral" } as const;
const TREND_TEXT = { up: "Up", down: "Down", range: "Range" } as const;
const PCR_TONE: Record<string, Tone> = { "call-heavy": "bearish", balanced: "neutral", "put-heavy": "bullish", "extreme-put": "warning" };

function Glance({ tone, label, value, valueTone }: { tone: string; label: string; value: string; valueTone?: Tone }) {
  return (
    <div className="min-w-0 rounded-[14px] border border-border px-2.5 py-2 max-[359px]:px-1.5 sm:px-3.5">
      <dt className="truncate text-[12px] font-medium leading-4" style={{ color: `hsl(var(--tone-${tone}-ink))` }}>
        {label}
      </dt>
      <dd className={cn("truncate font-num text-[15px] font-semibold leading-6 tabular-nums max-[359px]:text-[13px] sm:text-[19px] sm:leading-7", valueTone && valueTone !== "neutral" ? TONE[valueTone] : "")}>{value}</dd>
    </div>
  );
}

/** The market read: each signal with its value, what it means, and where it came from. */
export function MarketRead({ regime, settling = false }: { regime: Regime; /** History is still loading: signals are on their way, not missing. */ settling?: boolean }) {
  const { iv, trend, pcr, maxPain, expectedMove, dte, events } = regime;
  const ev = events.value ?? [];
  // A missing signal explains why some rules were skipped: show the tiles until the user hides them.
  const anyMissing = !settling && [iv, trend, pcr, maxPain, expectedMove, dte, events].some((s) => s.value === null);
  return (
    <section aria-labelledby="market-read-heading" className="rounded-[20px] border border-border bg-card p-3.5 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="market-read-heading" className="text-[12px] font-semibold uppercase leading-4 tracking-[0.05em] text-[hsl(var(--tone-blue-ink))]">
            Market read
          </h2>
          <p className="mt-0.5 truncate font-num text-[13px] leading-5 tabular-nums text-muted-foreground">
            {regime.symbol} <span className="font-semibold text-foreground">{formatNumberIN(regime.spot, 2)}</span> · {formatDateIST(regime.expiry).replace(/ \d{4}$/, "")} expiry
          </p>
        </div>
        <SectionToggle section="ideas-market-read" noun="signals" defaultOpen={anyMissing} className="-mr-2" />
      </div>
      <p className="mt-1.5 min-h-14 text-[21px] font-semibold leading-7 tracking-[-0.02em] sm:min-h-0 sm:text-[30px] sm:leading-10" data-testid="regime-headline">
        {regimeHeadline(regime)}
      </p>
      <dl className="mt-3 grid grid-cols-4 gap-1.5 sm:gap-2.5">
        <Glance tone="purple" label="IV rank" value={iv.value ? formatNumberIN(iv.value.rank, 0) : DASH} />
        <Glance tone="orange" label="20-day" value={trend.value ? formatPct(trend.value.changePct, { decimals: 1, signed: true }) : DASH} valueTone={trend.value ? TREND_TONE[trend.value.dir] : undefined} />
        <Glance tone="teal" label="PCR" value={pcr.value ? formatNumberIN(pcr.value.value, 2) : DASH} />
        <Glance tone="blue" label="Move" value={expectedMove.value ? `±${formatNumberIN(expectedMove.value.move, 0)}` : DASH} />
      </dl>
      <SectionRegion section="ideas-market-read" defaultOpen={anyMissing} label="Market read signals" className="mt-4 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4">
        <Tile
          label="IV rank"
          signal={iv}
          value={iv.value ? formatNumberIN(iv.value.rank, 0) : DASH}
          qualifier={iv.value ? { text: `IV ${iv.value.level}`, tone: LEVEL_TONE[iv.value.level] } : undefined}
          detail={
            iv.value ? (
              <>
                Percentile {iv.value.percentile !== null ? formatNumberIN(iv.value.percentile, 0) : DASH} · IV {formatNumberIN(iv.value.current, 1)}%
              </>
            ) : null
          }
        />
        <Tile
          label="Trend"
          signal={trend}
          value={trend.value ? TREND_TEXT[trend.value.dir] : DASH}
          qualifier={trend.value ? { text: `20-day ${formatPct(trend.value.changePct, { decimals: 1, signed: true })}`, tone: TREND_TONE[trend.value.dir] } : undefined}
          detail={
            trend.value ? (
              <>
                Noise band ±{formatNumberIN(trend.value.noisePct, 1)}% · range {formatStrike(Math.round(trend.value.low))}–{formatStrike(Math.round(trend.value.high))}
              </>
            ) : null
          }
        />
        <Tile
          label="PCR (OI)"
          signal={pcr}
          value={pcr.value ? formatNumberIN(pcr.value.value, 2) : DASH}
          qualifier={pcr.value ? { text: pcr.value.label.split(" · ")[0], tone: PCR_TONE[pcr.value.band] ?? "neutral" } : undefined}
          detail="Put open interest ÷ call open interest"
        />
        <Tile
          label="Max pain"
          signal={maxPain}
          value={maxPain.value ? formatStrike(maxPain.value.strike) : DASH}
          detail={
            maxPain.value ? (
              <>
                {formatPoints(maxPain.value.distance, 0)} ({formatPct(maxPain.value.distancePct, { decimals: 1, signed: true })}) from spot
                {maxPain.value.emMultiple !== null ? ` · ${formatNumberIN(maxPain.value.emMultiple, 2)}× the expected move` : ""}
              </>
            ) : null
          }
        />
        <Tile
          label="Expected move (1σ)"
          signal={expectedMove}
          value={expectedMove.value ? `±${formatNumberIN(expectedMove.value.move, 0)}` : DASH}
          qualifier={expectedMove.value ? { text: `±${formatNumberIN(expectedMove.value.pct, 1)}%`, tone: "neutral" } : undefined}
          detail={expectedMove.value ? `${formatStrike(Math.round(expectedMove.value.lower))}–${formatStrike(Math.round(expectedMove.value.upper))} by expiry` : null}
        />
        <Tile
          label="Days to expiry"
          signal={dte}
          value={dte.value !== null ? `${dte.value} ${dte.value === 1 ? "day" : "days"}` : DASH}
          qualifier={dte.value !== null && dte.value <= 1 ? { text: dte.value === 0 ? "Expiry today" : "Expiry tomorrow", tone: "warning" } : undefined}
          detail={`Expiry ${formatDateIST(regime.expiry)}`}
        />
        <Tile
          label="Events before expiry"
          signal={events}
          value={events.value ? (ev.length === 0 ? "None" : `${ev.length}`) : DASH}
          qualifier={ev.some((e) => e.kind !== "holiday") ? { text: "Event risk", tone: "warning" } : undefined}
          detail={
            events.value ? (
              ev.length === 0 ? (
                "No results, macro release or holiday before expiry."
              ) : (
                <span className="flex flex-col gap-0.5">
                  {ev.slice(0, 3).map((e) => (
                    <span key={`${e.date}-${e.title}`} className="truncate">
                      {formatDateIST(e.date)} · {e.title}
                    </span>
                  ))}
                  {ev.length > 3 ? <span>and {ev.length - 3} more</span> : null}
                </span>
              )
            ) : null
          }
        />
      </SectionRegion>
    </section>
  );
}
