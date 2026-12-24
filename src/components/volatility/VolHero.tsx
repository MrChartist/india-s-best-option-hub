/** The Volatility page's headline: how dear options are now, against their own last year. */
import { useMemo } from "react";
import { Hero, HeroStat, HeroStats, Track, TrackEnd, toneInk } from "@/components/analytics/Hero";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatNumberIN, type OHLC } from "@/lib/options";
import { fmtVol, fmtVolPts } from "@/lib/volatility/format";
import { hvSnapshot } from "@/lib/volatility/history";
import type { IvBasis, IvRankResult } from "./useVolatility";
import { rankReading } from "./rankReading";

export interface VolHeroProps {
  symbol: string;
  rank: IvRankResult;
  /** Live IV30 from the multi-expiry chain (percent). */
  iv30: number;
  iv30IsSample: boolean;
  bars: OHLC[] | undefined;
  barsIsSample?: boolean;
  basis: IvBasis;
  onBasisChange?: (b: IvBasis) => void;
  canUseVix: boolean;
}

export function VolHero({ symbol, rank, iv30, iv30IsSample, bars, barsIsSample = false, basis, onBasisChange, canUseVix }: VolHeroProps) {
  const hv = useMemo(() => (bars && bars.length ? hvSnapshot(bars) : null), [bars]);
  const { stats } = rank;
  const loading = rank.isLoading;
  // VRP compares 30-day implied with 20-day realised. Sample IV is only compared with sample bars.
  const ivUsable = Number.isFinite(iv30) && (!iv30IsSample || barsIsSample);
  const vrpIv = ivUsable ? iv30 : basis === "vix" ? rank.current : NaN;
  const hv20 = hv?.hv20 ?? NaN;
  const vrp = Number.isFinite(vrpIv) && Number.isFinite(hv20) ? vrpIv - hv20 : NaN;
  const none = `No history (${stats.n} day${stats.n === 1 ? "" : "s"})`;
  const reading = rankReading(stats.ivRank);
  const hasRange = !stats.insufficient && Number.isFinite(stats.low) && Number.isFinite(stats.high) && stats.high > stats.low;
  const all = [stats.low, stats.high, rank.current, hv20].filter(Number.isFinite);
  const lo = Math.min(...all);
  const hi = Math.max(...all);

  return (
    <Hero
      name={`${symbol} implied volatility`}
      busy={loading}
      label={
        <>
          <span>{symbol}</span>
          <span className="font-medium text-muted-foreground">{rank.basisLabel === "India VIX" ? "India VIX" : "30-day implied volatility"}</span>
        </>
      }
      value={loading ? "—" : fmtVol(rank.current)}
      aside={loading ? <span className="text-muted-foreground">Loading…</span> : reading ? <span style={{ color: toneInk(reading.tone) }}>{reading.text}</span> : <span className="text-muted-foreground">{none}</span>}
      action={
        canUseVix && onBasisChange ? (
          <ToggleGroup type="single" size="sm" value={basis} onValueChange={(v) => v && onBasisChange(v as IvBasis)} aria-label="IV rank basis" className="-my-1.5">
            <ToggleGroupItem value="vix" aria-label="India VIX" title="Rank India VIX">
              VIX
            </ToggleGroupItem>
            <ToggleGroupItem value="iv30" aria-label="ATM IV30" title="Rank the chain's 30-day ATM IV">
              IV30
            </ToggleGroupItem>
          </ToggleGroup>
        ) : undefined
      }
      visual={
        <div className="min-h-[76px] lg:pt-4">
          {hasRange ? (
            <Track
              min={lo}
              max={hi}
              label={`One-year range ${fmtVol(stats.low)} to ${fmtVol(stats.high)}. Now ${fmtVol(rank.current)}${Number.isFinite(hv20) ? `, 20-day realised ${fmtVol(hv20)}` : ""}.`}
              spans={[{ key: "yr", from: stats.low, to: stats.high, fill: "linear-gradient(90deg, hsl(var(--tone-teal-ink)), hsl(var(--tone-purple-ink)), hsl(var(--tone-pink-ink)))" }]}
              marks={[
                { key: "hv", at: hv20, color: toneInk("orange"), shape: "diamond" },
                { key: "now", at: rank.current, color: "hsl(var(--primary))", shape: "bead" },
              ]}
              ends={
                <div className="flex items-start justify-between gap-3">
                  <TrackEnd name="Year low" value={fmtVol(stats.low)} ink={toneInk("teal")} />
                  {Number.isFinite(hv20) ? <TrackEnd align="center" name="Realised 20d" value={fmtVol(hv20)} ink={toneInk("orange")} /> : null}
                  <TrackEnd align="right" name="Year high" value={fmtVol(stats.high)} ink={toneInk("pink")} />
                </div>
              }
            />
          ) : (
            <p className="pt-4 text-body-sm text-muted-foreground">
              {loading ? "" : `The one-year range needs at least 20 days of IV history. ${basis === "iv30" ? "Build it from the NSE bhavcopy below." : "India VIX history loads through the proxy."}`}
            </p>
          )}
        </div>
      }
    >
      <HeroStats>
        <HeroStat tone="purple" label="IV rank" value={stats.ivRank === null ? "—" : formatNumberIN(stats.ivRank, 0)} sub={stats.insufficient ? none : `${fmtVol(stats.low)} to ${fmtVol(stats.high)}`} hint="Where today's IV sits between the lowest (0) and highest (100) IV of the last year." />
        <HeroStat tone="blue" label="Percentile" value={stats.ivPercentile === null ? "—" : formatNumberIN(stats.ivPercentile, 0)} sub={stats.insufficient ? none : `of ${stats.n} days were lower`} hint="The share of days in the last year when IV was below today's level." />
        <HeroStat tone="orange" label="HV20" value={hv ? fmtVol(hv20) : "—"} sub={`60-day ${hv ? fmtVol(hv.hv60) : "—"}`} hint="Realised volatility of daily closes over the last 20 sessions, annualised with 252 trading days." />
        <HeroStat tone="teal" label="IV − HV" value={fmtVolPts(vrp).replace(/ pts$/, "")} sub="Points, IV30 minus HV20" hint="Volatility risk premium, in vol points. Positive means options price more movement than the market has recently delivered." />
      </HeroStats>
    </Hero>
  );
}
