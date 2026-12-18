import type { ReactNode } from "react";
import { DASH, formatDateIST, formatNumberIN, formatPct, formatPoints, formatStrike } from "@/lib/options";
import { regimeHeadline, type Known, type Regime } from "@/lib/ideas";
import { cn } from "@/lib/utils";
import { SectionRegion, SectionToggle } from "@/components/ui/section-toggle";

type Tone = "bullish" | "bearish" | "warning" | "info" | "neutral";

const TONE: Record<Tone, string> = {
  bullish: "bg-wash-profit text-bullish",
  bearish: "bg-wash-loss text-bearish",
  warning: "bg-wash-warning text-warning",
  info: "bg-wash-info text-info",
  neutral: "bg-muted text-muted-foreground",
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
    <div className="flex min-w-0 flex-col gap-1 rounded-[10px] bg-grouped-row p-3 sm:p-4" data-testid="signal-tile">
      <div className="flex min-h-6 items-center justify-between gap-2">
        <p className="text-label text-muted-foreground">{label}</p>
        {ok && qualifier ? <span className={cn("rounded-pill px-2 py-0.5 text-[11px] font-medium", TONE[qualifier.tone])}>{qualifier.text}</span> : null}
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

/** The market read: each signal with its value, what it means, and where it came from. */
export function MarketRead({ regime }: { regime: Regime }) {
  const { iv, trend, pcr, maxPain, expectedMove, dte, events } = regime;
  const ev = events.value ?? [];
  // A missing signal explains why some rules were skipped: show the tiles until the user hides them.
  const anyMissing = [iv, trend, pcr, maxPain, expectedMove, dte, events].some((s) => s.value === null);
  return (
    <section aria-labelledby="market-read-heading" className="rounded-tile border border-border bg-card p-4 sm:p-5">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="market-read-heading" className="text-title text-foreground">
          Market read
        </h2>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="text-body-sm text-muted-foreground">
            {regime.symbol} · spot <span className="font-num tabular-nums">{formatNumberIN(regime.spot, 2)}</span> · {formatDateIST(regime.expiry)} expiry
          </p>
          <SectionToggle section="ideas-market-read" noun="signals" defaultOpen={anyMissing} />
        </div>
      </div>
      <p className="text-headline text-foreground" data-testid="regime-headline">
        {regimeHeadline(regime)}
      </p>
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
