/** The Gamma exposure headline: how much futures hedging a 1% move would force, and where spot sits between the walls. */
import { Hero, HeroStat, HeroStats, Track, TrackLabels, toneInk } from "@/components/analytics/Hero";
import { chartColors } from "@/lib/chartTheme";
import type { GammaLevels, GammaRegime, GexConvention, GexTotals } from "@/lib/gexData";
import { Crore } from "@/components/analytics/Crore";
import { fmtCr, fmtLevel, pctFrom } from "./format";

export interface GexHeroProps {
  symbol: string;
  scope: string;
  spot: number;
  levels: GammaLevels | null;
  dealerFlip: number | null;
  maxPain: number;
  regime: GammaRegime;
  totals: GexTotals | null;
  convention: GexConvention;
  loading: boolean;
}

const REGIME: Record<GammaRegime, { text: string; ink: string }> = {
  damped: { text: "Hedging tends to damp moves", ink: "hsl(var(--bullish))" },
  amplified: { text: "Hedging tends to amplify moves", ink: "hsl(var(--bearish))" },
  neutral: { text: "Hedging is roughly balanced", ink: toneInk("slate") },
};

export function GexHero({ symbol, scope, spot, levels, dealerFlip, maxPain, regime, totals, convention, loading }: GexHeroProps) {
  const seller = convention === "sellerShortBoth";
  const flip = levels?.flip ?? dealerFlip;
  const flipIsDealer = (levels?.flip ?? null) === null && dealerFlip !== null;
  const net = totals?.netGex ?? NaN;
  const call = levels?.callWall ?? NaN;
  const put = levels?.putWall ?? NaN;
  const all = [spot > 0 ? spot : NaN, call, put, flip ?? NaN, maxPain].filter((v) => Number.isFinite(v) && v > 0);
  const pad = all.length ? Math.max((Math.max(...all) - Math.min(...all)) * 0.03, 1) : 0;
  const min = Math.min(...all) - pad;
  const max = Math.max(...all) + pad;
  const ready = !loading && all.length > 1 && Number.isFinite(call) && Number.isFinite(put);
  const reading = seller ? { text: "Writers are short gamma everywhere", ink: "hsl(var(--bearish))" } : REGIME[regime];

  return (
    <Hero
      name={`${symbol} net gamma exposure`}
      busy={loading}
      label={
        <>
          <span>{symbol} net GEX</span>
          <span className="font-medium text-muted-foreground">{scope}</span>
        </>
      }
      value={loading ? "—" : fmtCr(net, { signed: true })}
      valueClassName={net > 0 ? "text-bullish" : net < 0 ? "text-bearish" : undefined}
      aside={
        loading ? (
          <span className="text-muted-foreground">Loading…</span>
        ) : totals ? (
          <>
            <span className="block text-[13px] font-medium text-muted-foreground">of futures hedging per 1% move</span>
            <span style={{ color: reading.ink }}>{reading.text}</span>
          </>
        ) : (
          <span className="text-muted-foreground">No open interest to measure</span>
        )
      }
      visual={
        <div className="min-h-[76px] lg:pt-2">
          {ready ? (
            <Track
              min={min}
              max={max}
              label={`Put wall ${fmtLevel(put)}, spot ${fmtLevel(spot)}, call wall ${fmtLevel(call)}${flip !== null ? `, gamma flip ${fmtLevel(flip)}` : ""}.`}
              spans={[{ key: "walls", from: put, to: call, fill: "hsl(var(--primary) / 0.45)" }]}
              marks={[
                { key: "put", at: put, color: chartColors.put, shape: "tick" },
                { key: "call", at: call, color: chartColors.call, shape: "tick" },
                ...(flip !== null ? [{ key: "flip", at: flip, color: toneInk("orange"), shape: "diamond" as const }] : []),
                { key: "spot", at: spot, color: "hsl(var(--primary))", shape: "bead" },
              ]}
              ends={
                <TrackLabels
                  min={min}
                  max={max}
                  items={[
                    { key: "put", name: "Put wall", value: fmtLevel(put), at: put, ink: "hsl(var(--bullish))" },
                    { key: "spot", name: "Spot", value: fmtLevel(spot), at: spot, ink: "hsl(var(--primary-ink))" },
                    { key: "call", name: "Call wall", value: fmtLevel(call), at: call, ink: "hsl(var(--bearish))" },
                  ]}
                />
              }
            />
          ) : null}
        </div>
      }
    >
      <HeroStats>
        <HeroStat
          tone="orange"
          label={"Flip"}
          value={fmtLevel(flip)}
          sub={flip === null ? "None within 5%" : `${pctFrom(flip, spot)} from spot`}
          hint={`Where total gamma changes sign${flipIsDealer ? " in the dealer model; the seller view has no flip of its own" : ""}. Shown as the diamond on the scale.`}
        />
        <HeroStat tone="blue" label="Max pain" value={fmtLevel(maxPain > 0 ? maxPain : NaN)} sub={`${pctFrom(maxPain, spot) || "—"} from spot`} hint="The strike at which option buyers would be paid the least at expiry." />
        <HeroStat tone="purple" label="Magnet" value={fmtLevel(levels?.absGamma)} sub={`${pctFrom(levels?.absGamma, spot) || "—"} from spot`} hint="Absolute gamma: the strike holding the most call and put gamma together. Price often pins near it close to expiry." />
        <HeroStat tone="teal" label="Net DEX" value={<Crore value={totals?.dex ?? NaN} />} sub="₹ Cr delta-notional" hint="Net delta exposure: the rupee value of delta held across all strikes." />
      </HeroStats>
    </Hero>
  );
}
