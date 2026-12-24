/**
 * Where spot stands against this option's strike and breakeven, and what the premium is made of.
 * Everything here restates the quote: breakeven = strike ± premium, before charges.
 */
import { formatINR, formatNumberIN, formatPct, formatStrike, type OptionType } from "@/lib/options";
import { cn } from "@/lib/utils";

export function ContractTrack({ type, strike, spot, premium, intrinsic, timeValue }: { type: OptionType; strike: number; spot: number; premium: number; intrinsic: number; timeValue: number }) {
  if (!(spot > 0) || !(premium > 0)) return <p className="min-h-[124px] text-body-sm text-muted-foreground">The breakeven shows once this contract has a price.</p>;
  const call = type === "CE";
  const be = call ? strike + premium : strike - premium;
  const points = [strike, be, spot];
  const span = Math.max(...points) - Math.min(...points);
  const lo = Math.min(...points) - span * 0.22;
  const hi = Math.max(...points) + span * 0.22;
  const at = (v: number) => ((v - lo) / (hi - lo)) * 100;
  const gap = call ? be - spot : spot - be;
  const share = Number.isFinite(intrinsic) ? Math.min(1, Math.max(0, intrinsic / premium)) : NaN;
  // Lowest level first, so the labels read in the same order as the marks on the line.
  const marks = [
    { label: "Spot", v: spot, value: formatNumberIN(spot, 0), ink: "text-primary-ink" },
    { label: "Strike", v: strike, value: formatStrike(strike), ink: "" },
    { label: "Breakeven", v: be, value: formatNumberIN(be, 0), ink: "text-bullish" },
  ].sort((x, y) => x.v - y.v);
  return (
    <div className="space-y-3">
      <div role="img" aria-label={`Spot ${formatNumberIN(spot)}, strike ${formatStrike(strike)}, breakeven at expiry ${formatNumberIN(be)}`}>
        <div className="flex justify-between gap-2">
          {marks.map((m) => (
            <span key={m.label} className="text-[12px] leading-4 last:text-right [&:nth-child(2)]:text-center">
              <span className={cn("block", m.ink || "text-muted-foreground")}>{m.label}</span>
              <span className="font-num text-[15px] font-semibold leading-5 tabular-nums">{m.value}</span>
            </span>
          ))}
        </div>
        <div className="relative mt-1.5 h-6">
          <span className="absolute inset-x-0 top-2 h-2 rounded-pill border border-border" />
          <span className="absolute top-2 h-2" style={{ left: `${at(Math.min(strike, be))}%`, width: `${at(Math.max(strike, be)) - at(Math.min(strike, be))}%`, background: "hsl(var(--tone-orange-ink))" }} />
          <span className={cn("absolute top-2 h-2 bg-bullish", call ? "right-0 rounded-r-pill" : "left-0 rounded-l-pill")} style={call ? { left: `${at(be)}%` } : { width: `${at(be)}%` }} />
          <span className="absolute top-1 h-4 w-[3px] -translate-x-1/2 rounded-pill bg-foreground shadow-[0_0_0_2px_hsl(var(--card))]" style={{ left: `${at(strike)}%` }} />
          <span className="absolute top-0.5 h-5 w-5 -translate-x-1/2 rounded-full border-[5px] border-primary bg-card shadow-[0_0_0_2.5px_hsl(var(--card))]" style={{ left: `${at(spot)}%` }} />
        </div>
        <p className="text-[12px] leading-4 text-muted-foreground">
          {gap > 0 ? `Spot has to ${call ? "rise" : "fall"} ${formatNumberIN(gap, 0)} (${formatPct((gap / spot) * 100, { decimals: 2 })}) to reach the breakeven.` : `Spot is ${formatNumberIN(-gap, 0)} past the breakeven.`} At expiry a buyer gains in the green part, before charges.
        </p>
      </div>
      <div>
        <div className="flex justify-between gap-2 text-[12px] leading-4 tabular-nums">
          <span>
            <span className="text-primary-ink">Intrinsic</span> <span className="font-semibold">{formatINR(intrinsic)}</span>
          </span>
          <span>
            <span style={{ color: "hsl(var(--tone-orange-ink))" }}>Time value</span> <span className="font-semibold">{formatINR(timeValue)}</span>
          </span>
        </div>
        {Number.isFinite(share) ? (
          <div role="img" aria-label={`Intrinsic value is ${formatPct(share * 100, { decimals: 0 })} of the premium`} className="mt-1.5 flex h-2 gap-0.5 overflow-hidden rounded-pill">
            {share > 0 ? <span className="bg-primary" style={{ width: `${share * 100}%` }} /> : null}
            <span className="flex-1" style={{ background: "hsl(var(--tone-orange-ink))" }} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
