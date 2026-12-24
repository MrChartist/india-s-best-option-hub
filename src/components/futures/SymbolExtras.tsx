import { useMemo, type ReactNode } from "react";
import { Activity, CalendarRange, Percent, Wallet } from "lucide-react";
import { Later } from "@/components/analytics/Later";
import { SectionCard } from "@/components/analytics/SectionCard";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/screener/ScreenerUi";
import { isIndexSymbol } from "@/lib/options";
import type { FuturesMode } from "@/lib/futures/api";
import type { FuturesView } from "@/lib/futures/model";
import { calendarSpreadSeries } from "@/lib/futures/spread";
import { useIntraday, useLotSizes } from "@/lib/futures/useFuturesExtras";
import { lastSession, vwapSeries } from "@/lib/futures/vwap";
import { BasisCarry } from "./BasisCarry";
import { CalendarSpreadChart } from "./CalendarSpreadChart";
import { IntradayVwapChart } from "./IntradayVwapChart";
import { LotMargin } from "./LotMargin";

export interface SymbolExtrasProps {
  symbol: string;
  mode: FuturesMode | null;
  latest: FuturesView;
  views: FuturesView[];
  derived?: ReactNode;
}

/** Basis and carry, lot size and margin, calendar spreads and the intraday VWAP chart for one symbol. */
export function SymbolExtras({ symbol, mode, latest, views, derived }: SymbolExtrasProps) {
  const spreads = useMemo(() => calendarSpreadSeries(views, 60), [views]);
  const lots = useLotSizes(mode !== null && mode !== "sample");
  const near = latest.series[0];
  const intraday = useIntraday(symbol, mode, latest.date, near?.price ?? null);
  const session = useMemo(() => vwapSeries(lastSession(intraday.data?.candles ?? [])), [intraday.data]);
  const source = intraday.data?.source;
  const hasVwap = session.some((p) => p.vwap !== null);
  const priceLabel = source === "sample" ? `${symbol} near future` : `${symbol} ${isIndexSymbol(symbol) ? "index" : "cash"}`;

  return (
    <>
      <div className="grid gap-4 xl:grid-cols-2">
        <Later height={240}>
        <SectionCard title="Basis and cost of carry" icon={Percent} tone="teal" more="Basis = future − spot. Carry = basis ÷ spot. Annualised = carry × 365 ÷ calendar days to expiry (IST). Shown as — on expiry day." actions={derived} as="h3">
            <BasisCarry view={latest} />
        </SectionCard>
        </Later>
        <Later height={240}>
        <SectionCard title="Lot size and margin" icon={Wallet} tone="blue" more="Lot size from the app's NSE contract table (or the NSE lot-size file). Margin is an approximate percentage of contract value, not the exchange SPAN figure." as="h3">
            <LotMargin view={latest} fallbackLot={lots.data?.get(symbol) ?? null} />
        </SectionCard>
        </Later>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Later height={330}>
        <SectionCard title="Calendar spreads" icon={CalendarRange} tone="pink" more="Next − near and far − near futures prices on each stored session, in points. Load NSE history above for a longer view." actions={derived} as="h3">
            {spreads.filter((p) => p.nextNear !== null).length < 2 ? (
              <EmptyState title="Not enough sessions yet" body="Load NSE history above to chart the spreads." />
            ) : (
              <CalendarSpreadChart points={spreads} />
            )}
        </SectionCard>
        </Later>
        <Later height={330}>
        <SectionCard title="Intraday with VWAP" icon={Activity} tone="orange" more="Session VWAP = Σ(typical price × volume) ÷ Σ volume, reset each day. NSE futures candles are not in the data layer yet, so outside sample mode this charts the underlying's 15-minute candles." as="h3">
            {intraday.isLoading ? (
              <Skeleton className="h-[240px] w-full" />
            ) : session.length < 2 ? (
              <EmptyState
                title="No intraday candles"
                body="Intraday candles come from Dhan or Yahoo through the local proxy. Start the proxy and refresh."
              />
            ) : (
              <>
                <IntradayVwapChart points={session} priceLabel={priceLabel} />
                {source === "underlying" ? (
                  <p className="mt-2 text-body-sm text-muted-foreground">
                    {hasVwap
                      ? "Underlying 15-minute candles, not the futures contract."
                      : "Index candles carry no volume, so VWAP cannot be computed here. Underlying 15-minute candles, not the futures contract."}
                  </p>
                ) : null}
              </>
            )}
        </SectionCard>
        </Later>
      </div>
    </>
  );
}
