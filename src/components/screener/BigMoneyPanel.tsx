import { useMemo, useState } from "react";
import { Landmark, TrendingUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Hero, HeroStat, HeroStats } from "@/components/analytics/Hero";
import { SectionCard } from "@/components/analytics/SectionCard";
import { usePhone } from "@/components/analytics/usePhone";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatCompactIN, formatDateIST, formatINR, formatNumberIN } from "@/lib/options";
import { OI_JUMP_PCT, dealValue, oiJumps, summariseDeals, type DealRow } from "@/lib/screener/bigMoney";
import type { FeedMeta } from "@/lib/screener/banList";
import type { ScreenerRow } from "@/lib/screener/metrics";
import { useDeals } from "@/lib/screener/useScreener";
import { EmptyState, FeedBadge, Signed } from "./ScreenerUi";
import { CappedList, StockRow } from "./StockRows";

function DealsTable({ deals, fnoSet }: { deals: DealRow[]; fnoSet: Set<string> }) {
  const sorted = useMemo(() => [...deals].sort((a, b) => dealValue(b) - dealValue(a)).slice(0, 30), [deals]);
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full text-[14px]">
        <caption className="sr-only">Deals sorted by value</caption>
        <thead>
          <tr className="text-label text-muted-foreground [&>th]:shadow-[inset_0_calc(-1*var(--hairline))_0_hsl(var(--separator-strong))]">
            <th scope="col" className="px-4 py-2 text-left">
              Symbol
            </th>
            <th scope="col" className="px-2 py-2 text-left">
              Client
            </th>
            <th scope="col" className="px-2 py-2 text-left">
              Side
            </th>
            <th scope="col" className="px-2 py-2 text-right">
              Qty
            </th>
            <th scope="col" className="px-2 py-2 text-right">
              Price
            </th>
            <th scope="col" className="px-4 py-2 text-right">
              Value
            </th>
          </tr>
        </thead>
        <tbody className="zebra-rows">
          {sorted.map((d, i) => (
            <tr key={`${d.symbol}-${d.client}-${i}`}>
              <th scope="row" className="px-4 py-1.5 text-left font-semibold">
                {d.symbol}
                {fnoSet.has(d.symbol) ? (
                  <span className="ml-1.5 rounded-chip bg-wash-brand px-1 text-micro uppercase text-primary-ink">
                    F&amp;O
                  </span>
                ) : null}
                {d.date ? (
                  <div className="text-micro font-normal text-muted-foreground">{formatDateIST(d.date)}</div>
                ) : null}
              </th>
              <td className="max-w-[220px] truncate px-2" title={d.client}>
                {d.client || "—"}
              </td>
              <td className="px-2">
                <Badge variant={d.side === "BUY" ? "bullish" : "bearish"}>{d.side === "BUY" ? "Buy" : "Sell"}</Badge>
              </td>
              <td className="px-2 text-right font-num tabular-nums">{formatNumberIN(d.qty)}</td>
              <td className="px-2 text-right font-num tabular-nums">{formatINR(d.price, { decimals: 2 })}</td>
              <td className="px-4 text-right font-num font-semibold tabular-nums">
                {formatCompactIN(dealValue(d), { decimals: 2, symbol: true })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function BigMoneyPanel({
  rows,
  isSample,
  spurtsMeta,
}: {
  rows: ScreenerRow[];
  isSample: boolean;
  spurtsMeta: FeedMeta | null;
}) {
  const [kind, setKind] = useState<"bulk" | "block">("block");
  const bulk = useDeals("bulk");
  const block = useDeals("block");
  const active = kind === "bulk" ? bulk : block;
  const deals = useMemo(() => active.data?.data ?? [], [active.data]);
  const summary = useMemo(() => summariseDeals(deals).slice(0, 6), [deals]);
  const jumps = useMemo(() => oiJumps(rows), [rows]);
  const fnoSet = useMemo(() => new Set(rows.map((r) => r.symbol)), [rows]);

  const phone = usePhone();
  const byValue = useMemo(() => [...deals].sort((a, b) => dealValue(b) - dealValue(a)).slice(0, 30), [deals]);
  const top = summary[0];
  const cr = (v: number) => formatCompactIN(Math.abs(v), { decimals: 1, symbol: true });
  const pick = (
    <ToggleGroup type="single" value={kind} onValueChange={(v) => v && setKind(v as "bulk" | "block")} size="sm" aria-label="Deal type">
      <ToggleGroupItem value="block">Block</ToggleGroupItem>
      <ToggleGroupItem value="bulk">Bulk</ToggleGroupItem>
    </ToggleGroup>
  );

  return (
    <div className="space-y-3 sm:space-y-4">
      {top ? (
        <Hero
          name="Biggest net deal"
          label={<>Biggest {kind} deal {isSample ? null : <FeedBadge meta={active.data?.meta} eod />}</>}
          value={top.symbol}
          aside={<span className={top.net >= 0 ? "text-bullish" : "text-bearish"}>{top.net >= 0 ? "Net buy" : "Net sell"} {cr(top.net)}</span>}
        >
          {summary.length > 1 ? (
            <HeroStats className="hidden grid-cols-5 sm:grid">
              {summary.slice(1).map((s) => (
                <HeroStat key={s.symbol} tone="slate" label={s.symbol} value={<span className={s.net >= 0 ? "text-bullish" : "text-bearish"}>{cr(s.net)}</span>} sub={s.net >= 0 ? "Net buy" : "Net sell"} hint={`${s.symbol}: buys minus sells across ${kind} deals.`} />
              ))}
            </HeroStats>
          ) : null}
        </Hero>
      ) : null}
      <div className="grid items-start gap-3 sm:gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <SectionCard
          title="Large trades"
          icon={Landmark}
          tone="purple"
          more="Large cash-market trades reported by NSE. Block deals use a separate window (minimum ₹10 crore). Bulk deals are above 0.5% of a company's shares. Client names are as NSE publishes them."
          actions={pick}
          bodyClassName="px-0 pb-0 sm:px-0 sm:pb-0"
        >
          {active.isLoading ? (
            <div className="space-y-2 p-4" aria-busy="true">
              {["s1", "s2", "s3", "s4", "s5"].map((k) => (
                <div key={k} className="h-11 animate-pulse rounded-[14px] border border-border" />
              ))}
            </div>
          ) : deals.length === 0 ? (
            <EmptyState title={`No ${kind} deals reported`} body="NSE has not published any for the latest session yet." />
          ) : phone ? (
            <CappedList items={byValue} label="Deals by value">
              {(d, i) => (
                <StockRow
                  key={`${d.symbol}-${d.client}-${i}`}
                  symbol={d.symbol}
                  tag={<Badge variant={d.side === "BUY" ? "bullish" : "bearish"}>{d.side === "BUY" ? "Buy" : "Sell"}</Badge>}
                  sub={d.client || "—"}
                  value={formatCompactIN(dealValue(d), { decimals: 1, symbol: true })}
                  valueSub={`at ${formatINR(d.price, { decimals: 2 })}`}
                />
              )}
            </CappedList>
          ) : (
            <DealsTable deals={deals} fnoSet={fnoSet} />
          )}
        </SectionCard>

        <SectionCard
          title="New futures positions"
          icon={TrendingUp}
          tone="teal"
          more={`Stocks whose futures open interest rose more than ${OI_JUMP_PCT}%. With the price up, buyers are adding; with the price down, sellers are.`}
          actions={isSample ? undefined : <FeedBadge meta={spurtsMeta} label="OI spurts" />}
          bodyClassName="px-0 pb-0 sm:px-0 sm:pb-0"
        >
          {jumps.length === 0 ? (
            <EmptyState title={`No jump above ${OI_JUMP_PCT}%`} body="Nothing has crossed the threshold in the data received so far." />
          ) : (
            <CappedList items={jumps} label="Futures open interest jumps">
              {(j) => {
                const up = (j.changePct ?? 0) >= 0;
                return (
                  <StockRow
                    key={j.symbol}
                    symbol={j.symbol}
                    sub={<span className={up ? "text-bullish" : "text-bearish"}>{up ? "Buyers adding" : "Sellers adding"}</span>}
                    value={<>OI <Signed value={j.oiChangePct} decimals={1} /></>}
                    valueSub={<>Price <Signed value={j.changePct} /></>}
                  />
                );
              }}
            </CappedList>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
