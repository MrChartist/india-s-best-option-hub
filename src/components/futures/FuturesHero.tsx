/** The Futures headline: the near-month price, and how far each month trades from spot. */
import { Hero, HeroStat, HeroStats, toneInk } from "@/components/analytics/Hero";
import { usePhone } from "@/components/analytics/usePhone";
import { Signed } from "@/components/screener/ScreenerUi";
import { BUILDUP_LABEL, formatDateIST, formatNumberIN, formatPct } from "@/lib/options";
import type { FuturesView, RolloverComparison } from "@/lib/futures/model";
import { fmtOi, fmtPrice, shortDate } from "./format";

const DASH = "—";
const signed = (v: number | null | undefined, d = 2) => (typeof v === "number" && Number.isFinite(v) ? `${v > 0 ? "+" : v < 0 ? "−" : ""}${formatNumberIN(Math.abs(v), d)}` : DASH);
const signedPct = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? formatPct(v, { decimals: 1, signed: true }) : DASH);
const ink = (v: number | null | undefined) => (typeof v !== "number" || !Number.isFinite(v) || v === 0 ? undefined : v > 0 ? "text-bullish" : "text-bearish");
const MONTHS = ["Near", "Next", "Far"];

export function FuturesHero({ symbol, view, cmp, loading, unavailable }: { symbol: string; view: FuturesView | null; cmp: RolloverComparison; loading: boolean; unavailable?: string }) {
  const near = view?.series[0];
  const has = !!near && near.price !== null && near.price > 0;
  const phone = usePhone();
  const gap = near?.basis;
  const top = Math.max(1e-9, ...(view?.series ?? []).map((s) => Math.abs(s.basis ?? 0)));
  const months = (
        <div>
          <div className="flex justify-between text-[12px] font-medium leading-4 text-muted-foreground">
            <span>Premium or discount to spot</span>
            <span>Carry p.a.</span>
          </div>
          <ul className="mt-1.5 space-y-1.5" aria-label="Basis by month">
            {MONTHS.map((m, i) => {
              const s = view?.series[i];
              const b = s?.basis;
              const ok = typeof b === "number" && Number.isFinite(b);
              return (
                <li key={m} className="grid grid-cols-[88px_minmax(0,1fr)_62px_52px] items-center gap-2 text-[13px] leading-5">
                  <span className="truncate font-semibold">
                    {m} <span className="font-medium text-muted-foreground">{s ? shortDate(s.expiry) : ""}</span>
                  </span>
                  <span className="h-2.5 rounded-pill bg-foreground/10" aria-hidden="true">
                    {ok ? <span className={`block h-full min-w-[6px] rounded-pill ${b < 0 ? "bg-bearish" : "bg-bullish"}`} style={{ width: `${(Math.abs(b) / top) * 100}%` }} /> : null}
                  </span>
                  <span className={`text-right font-num font-semibold tabular-nums ${ink(b) ?? ""}`}>{signed(b)}</span>
                  <span className="text-right font-num tabular-nums text-muted-foreground">{signedPct(s?.carryPct)}</span>
                </li>
              );
            })}
          </ul>
        </div>
  );
  const stats = (
      <HeroStats>
        <HeroStat tone="blue" label="Spot" value={fmtPrice(view?.underlying).replace(/\.\d+$/, "")} sub={view ? `Close ${fmtPrice(view.underlying)}` : DASH} hint="The index or share price the futures are measured against." />
        <HeroStat tone="purple" label="Rollover" value={view && view.rolloverPct !== null ? `${view.rolloverPct.toFixed(1)}%` : DASH} sub={cmp.average === null ? "3-expiry average —" : `3-expiry average ${cmp.average.toFixed(1)}%`} hint="Share of all futures open interest already in the next and far months." />
        <HeroStat tone="orange" label="Roll cost" value={signedPct(view?.rollCost?.annualisedPct)} valueClassName={ink(view?.rollCost?.annualisedPct)} sub="Per year, near to next" hint="Next month minus near month, annualised over the gap between the two expiries." />
        <HeroStat tone="teal" label="Futures OI" value={fmtOi(view?.totalOi)} sub={`${signedPct(view?.totalOiChgPct)} on day`} hint="Open interest in all three months, in contracts." />
      </HeroStats>
  );
  return (
    <Hero
      name={`${symbol} near-month future`}
      busy={loading}
      label={
        <>
          <span>{symbol} near future</span>
          <span className="font-medium text-muted-foreground">{near ? `${formatDateIST(near.expiry)} expiry` : ""}</span>
        </>
      }
      value={has ? fmtPrice(near.price) : DASH}
      asideBelow
      aside={
        loading ? (
          <span className="text-muted-foreground">Loading…</span>
        ) : has ? (
          <>
            <Signed value={near.priceChg} suffix="" /> <Signed value={near.priceChgPct} />
            {near.buildup ? <span className="ml-2 text-[13px]" style={{ color: toneInk("purple") }}>{BUILDUP_LABEL[near.buildup]}</span> : null}
          </>
        ) : (
          <span className="text-[13px] font-medium text-muted-foreground">{unavailable ?? "No futures price yet"}</span>
        )
      }
      visual={phone ? undefined : months}
    >
      {phone && has && typeof gap === "number" ? (
        <p className="mt-2 text-[15px] leading-[21px]">
          Trades <span className={`font-semibold ${ink(gap) ?? ""}`}>{formatNumberIN(Math.abs(gap), 2)} points {gap < 0 ? "below" : "above"}</span> the {symbol} spot price of <span className="font-num font-semibold tabular-nums">{fmtPrice(view?.underlying)}</span>.
        </p>
      ) : null}
      {phone ? null : stats}
    </Hero>
  );
}
