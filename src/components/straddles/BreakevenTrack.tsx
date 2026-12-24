/**
 * Where spot stands between the pair's two breakevens at expiry. The green stretch is where a short
 * pair makes money (the premium is worth less than it costs now), the red ends are where a long
 * pair does. Marks: strike(s) below the line, spot on it, the 0.85 × straddle move as a bracket.
 */
import { formatNumberIN } from "@/lib/options";

export function BreakevenTrack({ low, high, spot, ce, pe, move }: { low: number; high: number; spot: number; ce: number; pe: number; move?: number }) {
  if (![low, high, spot, ce, pe].every(Number.isFinite) || high <= low) return <p className="min-h-[128px] text-body-sm text-muted-foreground sm:min-h-[112px]">Breakevens show once both legs have a price.</p>;
  const lo = Math.min(low, spot) - (high - low) * 0.12;
  const hi = Math.max(high, spot) + (high - low) * 0.12;
  const x = (v: number) => `${Math.min(100, Math.max(0, ((v - lo) / (hi - lo)) * 100))}%`;
  const inside = spot > low && spot < high;
  const strikes = ce === pe ? [ce] : [pe, ce];
  const hasMove = move !== undefined && Number.isFinite(move) && move > 0;
  const room = Math.min(spot - low, high - spot);
  return (
    <div
      role="img"
      aria-label={`Breakevens at expiry ${formatNumberIN(low)} and ${formatNumberIN(high)}; spot ${formatNumberIN(spot)} is ${inside ? "between" : "outside"} them`}
    >
      <div className="flex justify-between gap-2 text-[12px] leading-4">
        <span>
          <span className="block text-muted-foreground">Lower breakeven</span>
          <span className="font-num text-[15px] font-semibold leading-5 tabular-nums">{formatNumberIN(low, 0)}</span>
        </span>
        <span className="text-center">
          <span className="block text-primary-ink">Spot</span>
          <span className="font-num text-[15px] font-semibold leading-5 tabular-nums">{formatNumberIN(spot, 0)}</span>
        </span>
        <span className="text-right">
          <span className="block text-muted-foreground">Upper breakeven</span>
          <span className="font-num text-[15px] font-semibold leading-5 tabular-nums">{formatNumberIN(high, 0)}</span>
        </span>
      </div>
      <div className="relative mt-2 h-9">
        <span className="absolute inset-x-0 top-3 h-2 rounded-pill bg-bearish" />
        <span className="absolute top-3 h-2 rounded-[2px] bg-bullish shadow-[0_0_0_2px_hsl(var(--card))]" style={{ left: x(low), width: `calc(${x(high)} - ${x(low)})` }} />
        {strikes.map((k) => (
          <span key={k} className="absolute top-2 h-4 w-[3px] -translate-x-1/2 rounded-pill bg-foreground shadow-[0_0_0_2px_hsl(var(--card))]" style={{ left: x(k) }} />
        ))}
        <span className="absolute top-1.5 h-5 w-5 -translate-x-1/2 rounded-full border-[5px] border-primary bg-card shadow-[0_0_0_2.5px_hsl(var(--card))]" style={{ left: x(spot) }} />
        {hasMove ? <span className="absolute top-[28px] h-2 border-x border-b border-foreground/45" style={{ left: x(spot - move), width: `calc(${x(spot + move)} - ${x(spot - move)})` }} /> : null}
      </div>
      <p className="mt-0.5 text-[12px] leading-4 text-muted-foreground">
        At expiry, before costs, a short pair gains between these levels and a long pair outside them.{" "}
        {inside ? `Spot is ${formatNumberIN(room, 0)} from the nearer one.` : "Spot is outside them now."}
        {hasMove ? ` The bracket is the ±${formatNumberIN(move, 0)} implied move.` : ""}
      </p>
    </div>
  );
}
