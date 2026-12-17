import { useMemo, type ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, PanelHeader } from "@/components/screener/ScreenerUi";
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
        <Card className="min-w-0">
          <PanelHeader
            title="Basis and cost of carry"
            help="Basis = future − spot. Carry = basis ÷ spot. Annualised = carry × 365 ÷ calendar days to expiry (IST). Shown as — on expiry day."
          >
            {derived}
          </PanelHeader>
          <div className="p-4">
            <BasisCarry view={latest} />
          </div>
        </Card>
        <Card className="min-w-0">
          <PanelHeader
            title="Lot size and margin"
            help="Lot size from the app's NSE contract table (or the NSE lot-size file). Margin is an approximate percentage of contract value, not the exchange SPAN figure."
          />
          <div className="p-4">
            <LotMargin view={latest} fallbackLot={lots.data?.get(symbol) ?? null} />
          </div>
        </Card>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="min-w-0">
          <PanelHeader
            title="Calendar spreads"
            help="Next − near and far − near futures prices on each stored session, in points. Load NSE history above for a longer view."
          >
            {derived}
          </PanelHeader>
          <div className="p-4">
            {spreads.filter((p) => p.nextNear !== null).length < 2 ? (
              <EmptyState title="Not enough sessions yet" body="Load NSE history above to chart the spreads." />
            ) : (
              <CalendarSpreadChart points={spreads} />
            )}
          </div>
        </Card>
        <Card className="min-w-0">
          <PanelHeader
            title="Intraday with VWAP"
            help="Session VWAP = Σ(typical price × volume) ÷ Σ volume, reset each day. NSE futures candles are not in the data layer yet, so outside sample mode this charts the underlying's 15-minute candles."
          />
          <div className="p-4">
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
          </div>
        </Card>
      </div>
    </>
  );
}
