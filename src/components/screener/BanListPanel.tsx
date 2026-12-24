import { useMemo } from "react";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Ban, CalendarDays } from "lucide-react";
import { Hero } from "@/components/analytics/Hero";
import { SectionCard } from "@/components/analytics/SectionCard";
import { IconTile } from "@/components/ui/icon-tile";
import { Reveal } from "@/components/ui/reveal";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { addTradingDays, formatDateIST, formatNumberIN, istDateString } from "@/lib/options";
import { banCalendar, banSince, nearBanList } from "@/lib/screener/ban";
import type { BanData } from "@/lib/screener/banList";
import { MWPL_BAN_PCT, MWPL_DANGER_PCT, MWPL_EXIT_PCT, MWPL_NEAR_PCT } from "@/lib/screener/metrics";
import { EmptyState, FeedBadge } from "./ScreenerUi";
import { CappedList, StockRow } from "./StockRows";

/** How much of the market-wide limit is used, with a mark where the ban starts. */
function LimitBar({ pct }: { pct: number | null }) {
  if (pct === null) return null;
  return (
    <span
      role="meter"
      aria-label="Share of the position limit used"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.min(100, pct)}
      className="relative mr-7 mt-2 block h-1.5 rounded-full bg-foreground/10"
    >
      <span className={`absolute inset-y-0 left-0 rounded-full ${pct >= MWPL_DANGER_PCT ? "bg-bearish" : "bg-warning"}`} style={{ width: `${Math.min(100, pct)}%` }} />
      <span className="absolute -inset-y-1 w-0.5 rounded-full bg-foreground" style={{ left: `${MWPL_BAN_PCT}%` }} />
    </span>
  );
}

/** `pageSample`: the whole screener is in sample mode, so the page header already carries the one sample label. */
export function BanListPanel({ data, pageSample = false }: { data: BanData; pageSample?: boolean }) {
  const { ban, banMeta, mwpl, mwplMeta, history } = data;
  const banned = useMemo(() => ban?.symbols ?? [], [ban]);
  const mwplMap = useMemo(() => new Map(mwpl.map((m) => [m.symbol, m])), [mwpl]);
  const near = useMemo(() => nearBanList(mwpl, banned, MWPL_NEAR_PCT), [mwpl, banned]);
  const danger = near.filter((n) => n.mwplPct >= MWPL_DANGER_PCT);
  const entering = near.filter((n) => n.mwplPct >= MWPL_BAN_PCT);
  const exiting = banned.filter((s) => {
    const m = mwplMap.get(s);
    return m !== undefined && m.mwplPct < MWPL_EXIT_PCT;
  });
  const calendar = useMemo(() => banCalendar(history, 10).reverse(), [history]);
  const isSample = banMeta?.source === "sample";
  const nextSession = ban?.date ? addTradingDays(ban.date, 1) : addTradingDays(istDateString(), 1);

  if (data.isLoading) {
    return (
      <Card className="p-4" aria-busy="true">
        <div className="h-40 animate-pulse rounded-md bg-control-track" />
      </Card>
    );
  }

  const names = (list: string[]) => (list.length ? list.join(", ") : "None");
  return (
    <div className="space-y-3 sm:space-y-4">
      <Hero
        name="F&O ban"
        label={
          <>
            Banned today {ban?.date ? <span className="font-normal text-muted-foreground">{formatDateIST(ban.date)}</span> : null}
            {pageSample ? null : <FeedBadge meta={banMeta} eod />}
          </>
        }
        value={`${banned.length} ${banned.length === 1 ? "stock" : "stocks"}`}
        valueClassName={banned.length ? "text-bearish" : undefined}
        aside={<span className="text-warning">{danger.length} more close to the ban</span>}
      >
        <p className="mt-2 max-w-[70ch] text-[15px] leading-[21px]">
          In a banned stock you can only close positions. Opening a new one brings a penalty from the exchange.
        </p>
        <dl className="mt-3 grid gap-x-8 gap-y-2 border-t border-border pt-3 text-[14px] leading-5 sm:grid-cols-2">
          <div>
            <dt className="flex items-center gap-1.5 font-semibold text-bearish">
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" /> Likely to enter on {formatDateIST(nextSession).replace(/ \d{4}$/, "")}
            </dt>
            <dd>{names(entering.map((e) => e.symbol))}</dd>
          </div>
          <div>
            <dt className="flex items-center gap-1.5 font-semibold text-bullish">
              <ArrowDownRight className="h-4 w-4" aria-hidden="true" /> Likely to leave
            </dt>
            <dd>{names(exiting)}</dd>
          </div>
        </dl>
      </Hero>

      <div className="grid items-start gap-3 sm:gap-4 lg:grid-cols-2">
        <SectionCard
          title="In ban today"
          icon={Ban}
          tone="pink"
          more={`NSE bans a stock when open positions cross ${MWPL_BAN_PCT}% of the market-wide limit (MWPL). The ban ends once they fall below ${MWPL_EXIT_PCT}% at the end of a day.`}
          bodyClassName="px-0 pb-0 sm:px-0 sm:pb-0"
        >
          {banned.length === 0 ? (
            <EmptyState title="No stocks in the ban period" body="NSE's ban list for this trade date is empty." />
          ) : (
            <CappedList items={banned} label="Stocks in the F&O ban period">
              {(s) => {
                const m = mwplMap.get(s)?.mwplPct ?? null;
                const since = isSample ? null : banSince(s, history);
                const leaving = m !== null && m < MWPL_EXIT_PCT;
                return (
                  <StockRow
                    key={s}
                    symbol={s}
                    sub={
                      <>
                        {leaving ? <span className="text-bullish">Likely to leave next session</span> : `Banned until below ${MWPL_EXIT_PCT}%`}
                        {since ? ` · since ${formatDateIST(since)}` : ""}
                      </>
                    }
                    value={<span className="text-bearish">{m === null ? "—" : `${m.toFixed(1)}%`}</span>}
                    below={<LimitBar pct={m} />}
                  />
                );
              }}
            </CappedList>
          )}
        </SectionCard>

        <SectionCard
          title="Close to the ban"
          icon={AlertTriangle}
          tone="orange"
          more={`Stocks using ${MWPL_NEAR_PCT}% or more of the market-wide position limit (MWPL) that are not banned yet. From NSE's end-of-day open interest file.`}
          actions={pageSample ? undefined : <FeedBadge meta={mwplMeta} eod />}
          bodyClassName="px-0 pb-0 sm:px-0 sm:pb-0"
        >
          {near.length === 0 ? (
            <EmptyState title="Nothing near the ban" body={`No other stock is at or above ${MWPL_NEAR_PCT}% of its limit.`} />
          ) : (
            <CappedList items={near} label="Stocks close to the ban">
              {(n) => {
                const limit = mwplMap.get(n.symbol)?.limitNextDay;
                return (
                  <StockRow
                    key={n.symbol}
                    symbol={n.symbol}
                    sub={
                      <>
                        {n.mwplPct >= MWPL_BAN_PCT ? "Crossed 95%: ban likely" : `${(MWPL_BAN_PCT - n.mwplPct).toFixed(1)} points to the ban`}
                        {limit ? <span className="max-sm:hidden"> · limit next day {formatNumberIN(limit)}</span> : null}
                      </>
                    }
                    value={<span className={n.mwplPct >= MWPL_DANGER_PCT ? "text-bearish" : "text-warning"}>{n.mwplPct.toFixed(1)}%</span>}
                    below={<LimitBar pct={n.mwplPct} />}
                  />
                );
              }}
            </CappedList>
          )}
        </SectionCard>
      </div>

      <Reveal label="Ban calendar" hint="Which stocks entered and left, day by day" icon={<IconTile icon={CalendarDays} tone="purple" />}>
        <SectionCard title="Ban calendar" icon={CalendarDays} tone="purple" more="Entries and exits between the ban lists this device has seen. History builds up as you visit and stays in this browser.">
            {isSample ? (
              <EmptyState
                title="History needs live data"
                body="The ban calendar records the real NSE list each day you open the screener. Sample data is never stored."
              />
            ) : calendar.length === 0 ? (
              <EmptyState title="No history yet" body="Come back on the next trading day to see entries and exits." />
            ) : (
              <ol className="space-y-2">
                {calendar.map((d) => (
                  <li
                    key={d.date}
                    className="grid grid-cols-[96px_minmax(0,1fr)] gap-3 rounded-[14px] border border-border px-3 py-2 text-[13px]"
                  >
                    <time dateTime={d.date} className="font-medium">
                      {formatDateIST(d.date)}
                    </time>
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="mr-1 text-muted-foreground">{d.symbols.length} in ban</span>
                      {d.entered.map((s) => (
                        <Badge key={`in-${s}`} variant="bearish">
                          + {s}
                        </Badge>
                      ))}
                      {d.exited.map((s) => (
                        <Badge key={`out-${s}`} variant="bullish">
                          − {s}
                        </Badge>
                      ))}
                      {d.entered.length === 0 && d.exited.length === 0 ? (
                        <span className="text-muted-foreground">No change</span>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ol>
            )}
        </SectionCard>
      </Reveal>
    </div>
  );
}
