import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, CalendarX2, Download, Radio } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { INTRADAY_STRATEGY_LABEL, type IntradayOutput, type SkipKind } from "@/lib/backtest";
import { DASH, formatDateIST, formatNumberIN, getBrokerPreset } from "@/lib/options";
import { BacktestSummary } from "./BacktestSummary";
import { EquityChart } from "./EquityChart";
import { InSampleNote } from "./InSampleNote";
import { SplitTable } from "./SplitTable";
import { TradesTable } from "./TradesTable";
import { downloadTradesCsv } from "./exportCsv";
import type { IntradayResult } from "./useIntradayRunner";
import { PROXY_OFFLINE_HINT, SETUP_GUIDE_URL } from "@/lib/marketData/setupHelp";
import { Disclosure } from "@/components/ui/section-toggle";

const SKIP_LABEL: Record<SkipKind, string> = {
  "no-entry": "No entry snapshot",
  "no-exit": "Recording ended early",
  gap: "Gap in recording",
  "no-quote": "Missing quote",
  "no-iv": "No ATM IV",
  dte: "Outside DTE filter",
};

/** Shown when this device has no recorded snapshots of the symbol: how to record them, and no numbers. */
export function NoSnapshots({ symbol, others }: { symbol: string; others: string[] }) {
  return (
    <div className="rounded-[20px] border border-border bg-card px-4 py-8 sm:px-8" role="status">
      <div className="mx-auto max-w-xl">
        <div className="flex h-10 w-10 items-center justify-center rounded-[9px] bg-control-track">
          <Radio className="h-5 w-5 text-info" aria-hidden="true" />
        </div>
        <h2 className="mt-3 text-[22px] font-semibold leading-7 tracking-[-0.02em]">No {symbol} snapshots on this device yet</h2>
        <p className="mt-1 text-body-sm text-muted-foreground">
          Intraday backtests replay option-chain snapshots recorded here. There is nothing to replay, so no results are shown. Prices are never generated or filled in.
        </p>
        <h3 className="mt-4 text-body-sm font-semibold text-foreground">How to record them</h3>
        <ol className="mt-1 list-decimal space-y-1.5 pl-5 text-body-sm text-muted-foreground">
          <li>
            Connect live data so the data pill in the toolbar reads Live. {PROXY_OFFLINE_HINT} Sample and delayed chains are never recorded.
          </li>
          <li>
            Keep Option Hub open during market hours (09:15–15:30 IST). The built-in recorder saves the NIFTY, BANKNIFTY and SENSEX chains about once a minute on any page; other symbols record while their Straddles or Expiry day page is open.
          </li>
          <li>
            To record with this tab closed, turn on the proxy's background recorder (see the{" "}
            <a href={SETUP_GUIDE_URL} target="_blank" rel="noreferrer" className="font-semibold text-info underline-offset-2 hover:underline">
              setup guide
            </a>
            ). Its snapshots are copied into this browser the next time the app opens.
          </li>
          <li>
            Check what is recorded under{" "}
            <Link to="/broker-settings" className="font-semibold text-info underline-offset-2 hover:underline">
              Broker settings → Snapshot recorder history
            </Link>
            . Finished days are kept as 5-minute bars for 30 days.
          </li>
        </ol>
        {others.length > 0 ? (
          <p className="mt-4 rounded-md bg-wash-info px-3 py-2 text-body-sm text-info">This device has recordings for {others.join(", ")}. Switch the underlying to test those.</p>
        ) : null}
      </div>
    </div>
  );
}

function Coverage({ o }: { o: IntradayOutput }) {
  const c = o.coverage;
  const [all, setAll] = useState(false);
  const shown = all ? c.skipped : c.skipped.slice(0, 6);
  return (
    <section className="rounded-[20px] border border-border bg-card p-3.5 sm:p-5" aria-labelledby="bt-cov-h">
      <h2 id="bt-cov-h" className="text-[17px] font-semibold leading-6 tracking-[-0.01em]">
        Data coverage
      </h2>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-body-sm sm:grid-cols-4">
        <div>
          <dt className="text-[12.5px] font-medium text-muted-foreground">Recorded days</dt>
          <dd className="font-num text-lead font-semibold">{c.recordedDays.length}</dd>
        </div>
        <div>
          <dt className="text-[12.5px] font-medium text-muted-foreground">Tested days</dt>
          <dd className="font-num text-lead font-semibold">{c.testedDays.length}</dd>
        </div>
        <div>
          <dt className="text-[12.5px] font-medium text-muted-foreground">Skipped days</dt>
          <dd className="font-num text-lead font-semibold">{c.skipped.length}</dd>
        </div>
        <div>
          <dt className="text-[12.5px] font-medium text-muted-foreground">Snapshot step</dt>
          <dd className="font-num text-lead font-semibold">{Number.isFinite(c.medianStepMin) ? `${formatNumberIN(c.medianStepMin, 0)} min` : DASH}</dd>
        </div>
      </dl>
      {c.testedDays.length > 0 ? (
        <p className="mt-2 text-body-sm text-muted-foreground">
          Tested {formatDateIST(c.testedDays[0])} – {formatDateIST(c.testedDays[c.testedDays.length - 1])} from {formatNumberIN(c.snapshots)} recorded snapshots.
        </p>
      ) : null}
      {c.skipped.length > 0 ? (
        <>
          <h3 className="mt-3 flex items-center gap-1.5 text-body-sm font-semibold text-foreground">
            <CalendarX2 className="h-4 w-4 text-warning" aria-hidden="true" /> Skipped days (prices are never filled in)
          </h3>
          <ul className="mt-1 divide-y divide-border">
            {shown.map((s) => (
              <li key={s.date} className="flex flex-col py-2 text-body-sm sm:flex-row sm:items-baseline sm:gap-3">
                <span className="shrink-0 font-num font-semibold text-foreground">{formatDateIST(s.date)}</span>
                <span className="shrink-0 text-warning">{SKIP_LABEL[s.kind]}</span>
                <span className="min-w-0 text-muted-foreground">{s.reason}</span>
              </li>
            ))}
          </ul>
          {c.skipped.length > 6 ? (
            <Button size="pill" variant="ghost" className="mt-1" onClick={() => setAll((v) => !v)}>
              {all ? "Show fewer" : `Show all ${c.skipped.length}`}
            </Button>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

/** Per-leg mode: how the sold legs closed, so a one-leg stop is visible without opening every row. */
function LegExitCounts({ o }: { o: IntradayOutput }) {
  const sold = o.trades.flatMap((t) => t.legs.filter((l) => l.side === "SELL"));
  const n = (r: string) => sold.filter((l) => (l.exitReason ?? "time") === r).length;
  const reentries = o.trades.filter((t) => (t.reentry ?? 0) > 0).length;
  return (
    <p className="mb-2 px-1 text-body-sm text-muted-foreground" aria-label="Per-leg exits">
      Sold legs: <span className="font-num font-semibold text-bearish">{n("stop")}</span> stopped ·{" "}
      <span className="font-num font-semibold text-bullish">{n("target")}</span> at target ·{" "}
      <span className="font-num font-semibold text-foreground">{n("time")}</span> held to {o.config.exitTime}
      {reentries > 0 ? ` · ${reentries} leg re-entr${reentries === 1 ? "y" : "ies"}` : ""}. Each leg shows its own exit.
    </p>
  );
}

/** Results of an intraday run: coverage first, then the numbers when any day could be tested. */
export function IntradayResults({ result, stale }: { result: IntradayResult; stale: boolean }) {
  const o = result.output;
  const [tab, setTab] = useState("trades");
  if (o.coverage.recordedDays.length === 0) {
    return <NoSnapshots symbol={o.symbol} others={result.symbolsRecorded.filter((s) => s !== o.symbol)} />;
  }
  const broker = getBrokerPreset(o.config.brokerId);
  return (
    <div className={stale ? "space-y-4 opacity-60 transition-opacity" : "space-y-4 transition-opacity"}>
      <Coverage o={o} />
      {o.trades.length === 0 ? (
        <div className="rounded-[20px] border border-border bg-card px-4 py-8 text-center">
          <AlertTriangle className="mx-auto h-6 w-6 text-warning" aria-hidden="true" />
          <h2 className="mt-2 text-[17px] font-semibold">No day could be tested</h2>
          <p className="mx-auto mt-1 max-w-md text-body-sm text-muted-foreground">
            Every recorded day was skipped (see above). Record full sessions from before {o.config.entryTime} to after {o.config.exitTime}, or widen the max gap.
          </p>
        </div>
      ) : (
        <>
          <BacktestSummary stats={o.stats} capital={o.config.capital} intraday />
          <InSampleNote />
          <section className="rounded-[20px] border border-border bg-card p-3.5 sm:p-5" aria-labelledby="bt-ieq-h">
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="bt-ieq-h" className="text-[17px] font-semibold leading-6 tracking-[-0.01em]">
                Equity and drawdown by tested day
              </h2>
              <p className="text-body-sm text-muted-foreground">Net of charges · on-device snapshots</p>
            </div>
            <EquityChart points={o.equity} capital={o.config.capital} sample={false} />
          </section>
          <section className="rounded-[20px] border border-border bg-card p-3.5 sm:p-5" aria-label="Intraday trade breakdown">
            <Tabs value={tab} onValueChange={setTab}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <TabsList className="h-auto min-h-7 flex-wrap">
                  <TabsTrigger value="trades">Trades ({o.trades.length})</TabsTrigger>
                  <TabsTrigger value="exit">Exit reason</TabsTrigger>
                  <TabsTrigger value="weekday">Weekday</TabsTrigger>
                </TabsList>
                <Button
                  size="pill"
                  variant="outline"
                  onClick={() => downloadTradesCsv(o.trades, o.symbol, "snapshots", `backtest_intraday_${o.symbol}_${o.config.strategy}_${o.coverage.testedDays[0]}_${o.coverage.testedDays[o.coverage.testedDays.length - 1]}.csv`)}
                >
                  <Download aria-hidden="true" /> Export CSV
                </Button>
              </div>
              <TabsContent value="trades" className="mt-3">
                {o.config.stopMode === "leg" ? <LegExitCounts o={o} /> : null}
                <TradesTable trades={o.trades} symbol={o.symbol} sample={false} />
              </TabsContent>
              <TabsContent value="exit" className="mt-3">
                <SplitTable rows={o.byReason} caption="Intraday results by exit reason" groupLabel="Exit" empty="No trades." />
              </TabsContent>
              <TabsContent value="weekday" className="mt-3">
                <SplitTable rows={o.byWeekday} caption="Intraday results by weekday" groupLabel="Day" empty="No trades." />
              </TabsContent>
            </Tabs>
          </section>
          <section aria-label="How the intraday test was run">
            <Disclosure section="backtest-intraday-method" summary="How this was tested" bodyClassName="rounded-[20px] border border-border bg-card p-3.5 sm:p-5">
            <ul className="grid gap-x-6 gap-y-1.5 text-body-sm text-muted-foreground sm:grid-cols-2">
              <li>
                <span className="font-semibold text-foreground">Data:</span> recorded last traded prices from this device's chain snapshots. No price is modelled or interpolated.
              </li>
              <li>
                <span className="font-semibold text-foreground">Rules:</span> {INTRADAY_STRATEGY_LABEL[o.config.strategy]} at {o.config.entryTime}, exit {o.config.exitTime}
                {o.config.stopPct !== null ? `, stop ${o.config.stopPct}%` : ""}
                {o.config.targetPct !== null ? `, target ${o.config.targetPct}%` : ""}
                {o.config.stopMode === "leg"
                  ? ` of each sold leg's own premium (legs exit separately${o.config.trailToCost ? "; after a stop the other legs' stops move to cost" : ""}), up to ${o.config.maxReentries} re-entr${o.config.maxReentries === 1 ? "y" : "ies"} per leg after a stop.`
                  : ` of the position's premium, up to ${o.config.maxReentries} re-entr${o.config.maxReentries === 1 ? "y" : "ies"} after a stop.`}
              </li>
              <li>
                <span className="font-semibold text-foreground">Fills:</span> at the snapshot that triggered the exit, with {formatNumberIN(o.config.slippagePct, 1)}% slippage. Between snapshots the price is unknown, so a real stop can fill earlier or later.
              </li>
              <li>
                <span className="font-semibold text-foreground">Costs:</span> {broker?.name ?? "Broker"} brokerage, STT, exchange, SEBI, stamp duty and GST at each date's rates.
              </li>
            </ul>
            </Disclosure>
          </section>
        </>
      )}
    </div>
  );
}
