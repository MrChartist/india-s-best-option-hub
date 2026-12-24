/**
 * Max pain headline: the strike where writers would pay out least, large, over the payout curve it
 * comes from. Point at, tap or arrow along the curve to read what writers would pay if the expiry
 * settled there. Payout is converted to rupees (contracts × lot size). Plain SVG: nothing to load.
 */
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HelpTip } from "@/components/ui/help-tip";
import { inferOiUnit } from "@/lib/gexData";
import { formatCompactIN, formatDateIST, formatNumberIN, maxPainCurve } from "@/lib/options";
import type { OptionData } from "@/lib/mockData";
import { optimizerTargetUrl, pcrSignal } from "@/lib/oiUtils";
import { cn } from "@/lib/utils";
import { emMethodTag } from "./emMethod";
import { fmtRatio, fmtStrike } from "./format";
import { Hero, HeroStat, HERO_LABEL, HERO_NUMBER } from "./kit";
import { toneInk } from "./toneInk";
import type { ExpiryRow } from "./MaxPainTable";
import { EmptyState } from "./shared";
import { usePhone } from "./usePhone";
import { useScrub } from "./useScrub";

interface Props {
  /** Underlying, for the optimizer hand-off. */
  symbol: string;
  chain: OptionData[];
  spot: number;
  expiry: string;
  lotSize: number;
  /** PCR and expected move of the same expiry. */
  summary?: ExpiryRow;
  badges?: ReactNode;
}

const rupees = (v: number) => (Number.isFinite(v) ? formatCompactIN(v, { symbol: true }) : "—");
/** Whole units, for the narrow phone tiles; the line under the curve has the full figure. */
const short = (v: number) => (Math.abs(v) >= 1e9 ? formatCompactIN(v, { symbol: true, decimals: 0 }) : rupees(v));

export function MaxPainCurve({ symbol, chain, spot, expiry, lotSize, summary, badges }: Props) {
  const phone = usePhone();
  const [picked, setPicked] = useState<number | null>(null);
  const view = useMemo(() => {
    const curve = maxPainCurve(chain);
    if (curve.length < 2) return null;
    const unit = inferOiUnit(chain, lotSize);
    const mult = unit === "contracts" && lotSize > 0 ? lotSize : 1;
    let min = curve[0];
    for (const p of curve) if (p.total < min.total) min = p;
    // Keep the readable part: within ±10% of spot (or of max pain when spot is unknown).
    const centre = spot > 0 ? spot : min.strike;
    const near = curve.filter((p) => Math.abs(p.strike - centre) / centre <= 0.1);
    const rows = (near.length >= 5 ? near : curve).map((p) => ({ strike: p.strike, ce: p.cePayout * mult, pe: p.pePayout * mult, total: p.total * mult }));
    // Payout if expiry were at spot: interpolate between neighbouring strikes.
    let atSpot = NaN;
    if (spot > 0) {
      for (let i = 1; i < curve.length; i++) {
        const a = curve[i - 1];
        const b = curve[i];
        if (spot >= a.strike && spot <= b.strike) {
          const w = b.strike === a.strike ? 0 : (spot - a.strike) / (b.strike - a.strike);
          atSpot = (a.total + w * (b.total - a.total)) * mult;
          break;
        }
      }
    }
    const lo = rows[0].strike;
    const hi = rows[rows.length - 1].strike;
    const top = Math.max(1, ...rows.map((r) => r.total));
    const x = (k: number) => ((k - lo) / (hi - lo)) * 100;
    const y = (v: number) => 100 - (v / top) * 92;
    const line = (f: (r: (typeof rows)[number]) => number) => rows.map((r) => `${x(r.strike).toFixed(2)},${y(f(r)).toFixed(2)}`);
    const calls = line((r) => r.ce);
    const total = line((r) => r.total);
    return {
      rows,
      min: { strike: min.strike, total: min.total * mult },
      atSpot,
      unit,
      x,
      y,
      lo,
      hi,
      callArea: `M${calls.join("L")}L100,100L0,100Z`,
      putArea: `M${total.join("L")}L${[...calls].reverse().join("L")}Z`,
      total: `M${total.join("L")}`,
    };
  }, [chain, spot, lotSize]);

  const strikes = view?.rows.map((r) => r.strike) ?? [];
  const nearest = (k: number) => strikes.reduce((best, s, i) => (Math.abs(s - k) < Math.abs(strikes[best] - k) ? i : best), 0);
  const start = Math.max(0, strikes.indexOf(picked ?? view?.min.strike ?? NaN));
  const { index, props } = useScrub(strikes.length, start, (i) => setPicked(strikes[i]), (f) => (view ? nearest(view.lo + f * (view.hi - view.lo)) : 0));

  if (!view) {
    return (
      <Hero label="Max pain">
        <EmptyState title="No open interest for this expiry" />
      </Hero>
    );
  }

  const at = view.rows[index];
  const gap = view.min.strike - spot;
  const sig = pcrSignal(summary?.pcr.pcrOI ?? NaN);
  const spotX = spot >= view.lo && spot <= view.hi ? view.x(spot) : NaN;
  const minX = view.x(view.min.strike);
  const labels = [0.02, 0.26, 0.5, 0.74, 0.98].map((f) => strikes[Math.round(f * (strikes.length - 1))]);

  return (
    <Hero label="Max pain">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={HERO_LABEL} style={toneInk("orange")}>
            Max pain
          </p>
          <p className={HERO_NUMBER}>{fmtStrike(view.min.strike)}</p>
          <p className="text-[13px] leading-5 tabular-nums text-muted-foreground">
            {spot > 0 ? (
              <>
                <span className="font-semibold text-foreground">{gap === 0 ? "At spot" : `${formatNumberIN(Math.abs(gap), 0)} pts ${gap > 0 ? "above" : "below"} spot`}</span>
                {gap === 0 ? "" : ` (${gap > 0 ? "+" : "−"}${Math.abs((gap / spot) * 100).toFixed(2)}%)`}
              </>
            ) : (
              "Spot not available"
            )}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className={cn(HERO_LABEL, "text-primary-ink")}>{symbol} spot</p>
          <p className="font-num text-[19px] font-semibold leading-7 tracking-[-0.02em] tabular-nums sm:text-[24px] sm:leading-9">{spot > 0 ? formatNumberIN(spot, 2, { minDecimals: 2 }) : "—"}</p>
          {badges}
        </div>
      </div>

      <div className="mt-3 flex items-center gap-1.5 text-[13px]">
        <h2 className="text-[13px] font-semibold leading-5 tracking-normal">Max pain payout curve</h2>
        <HelpTip
          label="About Max pain payout curve"
          text={`Total writer payout if ${expiry ? formatDateIST(expiry) : "this"} expiry settles at each strike, worked out in your browser from open interest. The lowest point is max pain. ${view.unit === "contracts" ? `OI is read as contracts and multiplied by the lot size (${lotSize}).` : "OI is read as quantity."} Max pain is a reference level, not a forecast; it tends to matter most in the last session before expiry.`}
        />
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label="Writer payout by settlement price"
        aria-valuemin={view.lo}
        aria-valuemax={view.hi}
        aria-valuenow={at.strike}
        aria-valuetext={`Settle at ${fmtStrike(at.strike)}: writers pay ${rupees(at.total)}, calls ${rupees(at.ce)}, puts ${rupees(at.pe)}`}
        className="relative mt-1 h-[176px] cursor-crosshair touch-pan-y select-none rounded-[8px] focus-visible:shadow-focus focus-visible:outline-none sm:h-[250px]"
        {...props}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden="true">
          <path d={view.callArea} className="fill-chart-call/20" />
          <path d={view.putArea} className="fill-chart-put/20" />
          <path d={view.total} fill="none" className="stroke-foreground" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          <line x1="0" x2="100" y1="100" y2="100" className="stroke-foreground/25" vectorEffect="non-scaling-stroke" />
        </svg>
        {Number.isFinite(spotX) ? <span className="pointer-events-none absolute inset-y-0 w-px bg-primary" style={{ left: `${spotX}%` }} /> : null}
        <span className="pointer-events-none absolute inset-y-0 w-px bg-[hsl(var(--tone-orange-ink))]" style={{ left: `${minX}%` }} />
        <span className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[3px] bg-[hsl(var(--tone-orange-ink))] shadow-[0_0_0_2.5px_hsl(var(--card))]" style={{ left: `${minX}%`, top: `${view.y(view.min.total)}%` }} />
        {at.strike !== view.min.strike ? <span className="pointer-events-none absolute inset-y-0 w-px bg-foreground/50" style={{ left: `${view.x(at.strike)}%` }} /> : null}
        {at.strike !== view.min.strike ? <span className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-foreground bg-card" style={{ left: `${view.x(at.strike)}%`, top: `${view.y(at.total)}%` }} /> : null}
      </div>
      <div className="relative mt-1 h-4 font-num text-[11px] leading-4 tabular-nums text-muted-foreground" aria-hidden="true">
        {[...new Set(labels)].map((k) => (
          <span key={k} className="absolute -translate-x-1/2" style={{ left: `clamp(19px, ${view.x(k)}%, calc(100% - 19px))` }}>
            {fmtStrike(k)}
          </span>
        ))}
      </div>

      <div className="mt-2 grid grid-cols-3 rounded-[14px] border border-border sm:grid-cols-4" aria-hidden="true">
        <Read label={phone ? `At ${fmtStrike(at.strike)}` : `Settle at ${fmtStrike(at.strike)}`} value={rupees(at.total)} strong />
        <Read label={phone ? "Calls pay" : "Call writers pay"} value={rupees(at.ce)} cls="text-chart-call" />
        <Read label={phone ? "Puts pay" : "Put writers pay"} value={rupees(at.pe)} cls="text-chart-put" />
        <Read label="Above the minimum" value={rupees(at.total - view.min.total)} className="max-sm:hidden" />
      </div>

      <div className="mt-2 grid grid-cols-4 gap-1.5 sm:gap-2">
        <HeroStat tone="orange" label={phone ? "At pain" : "Payout at max pain"} value={phone ? short(view.min.total) : rupees(view.min.total)} valueClass="max-sm:text-[13px] max-[359px]:!text-[11px] max-[359px]:tracking-tight" sub="The lowest payout" hint="What call and put writers together would pay if the expiry settled at max pain." />
        <HeroStat
          tone="blue"
          label={phone ? "At spot" : "Payout at spot"}
          value={phone ? short(view.atSpot) : rupees(view.atSpot)}
          valueClass="max-sm:text-[13px] max-[359px]:!text-[11px] max-[359px]:tracking-tight"
          sub={Number.isFinite(view.atSpot) ? `${rupees(view.atSpot - view.min.total)} above minimum` : undefined}
          hint="What writers would pay if the expiry settled at today's spot price."
        />
        <HeroStat tone="purple" label="PCR" metric="pcr" value={fmtRatio(summary?.pcr.pcrOI)} valueClass={sig.className} sub={sig.label} hint={`Put OI divided by call OI for this expiry. ${sig.description}`} />
        <HeroStat
          tone="teal"
          label={phone ? "Move" : "Expected move"}
          metric="em"
          value={summary?.expectedMove ? `±${formatNumberIN(summary.expectedMove, 0)}` : "—"}
          sub={summary?.emSource ? `${emMethodTag(summary.emSource)}, to expiry` : "Needs IV or a straddle"}
          hint="The range options price in by expiry, in points either side of spot."
        />
      </div>

      <Button asChild variant="outline" className="mt-3 w-full gap-1 sm:w-auto [@media(pointer:coarse)]:h-11">
        <Link to={optimizerTargetUrl(symbol, view.min.strike)} title={`Find strategies that profit if ${symbol} settles near ${fmtStrike(view.min.strike)}`} aria-label="Open optimizer with target = max pain">
          Optimizer with target {fmtStrike(view.min.strike)} <ArrowUpRight />
        </Link>
      </Button>
    </Hero>
  );
}

function Read({ label, value, cls, strong, className }: { label: string; value: string; cls?: string; strong?: boolean; className?: string }) {
  return (
    <div className={cn("min-w-0 border-border px-2.5 py-1.5 [&:not(:first-child)]:border-l sm:px-3.5", className)}>
      <span className={cn("block truncate text-[12px] leading-4 max-[359px]:text-[11px]", cls ?? (strong ? "font-semibold text-foreground" : "text-muted-foreground"))}>{label}</span>
      <span className="block truncate font-num text-[15px] font-semibold leading-6 tabular-nums max-[359px]:text-[13px]">{value}</span>
    </div>
  );
}
