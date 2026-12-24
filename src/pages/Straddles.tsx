/**
 * Straddles: any symbol, any expiry, any trading day. The rolling ATM straddle, a fixed strike or a
 * custom CE/PE pair through the session (premium with VWAP, the legs, premium against spot and a
 * multi-strike comparison), plus a multi-day view from NSE bhavcopy. Intraday history comes from
 * snapshots recorded in this browser, or a clearly labelled sample session.
 */
import { useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, CircleDot, FlaskConical, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Hero, HeroStat, HERO_NUMBER, LazyBlock, PageBar, SheetRow } from "@/components/oi/kit";
import { ExpiryPills } from "@/components/oi/shared";
import { usePhone } from "@/components/oi/usePhone";
import { SymbolSearch } from "@/components/option-chain/SymbolSearch";
import { ALL_SYMBOLS, canonicalSymbol } from "@/components/option-chain/symbols";
import { analyseStraddle, hhmmIST, signTone } from "@/components/expiry/expiryMath";
import { ModeBadge, Notice } from "@/components/expiry/ExpiryUi";
import { PageModeContext } from "@/components/expiry/pageMode";
import { useExpirySession, useNow } from "@/components/expiry/useExpirySession";
import { BreakevenTrack } from "@/components/straddles/BreakevenTrack";
import { OpenInBuilder } from "@/components/straddles/OpenInBuilder";
import { StraddleControls } from "@/components/straddles/StraddleControls";
import { sellerPnlSinceOpen } from "@/components/straddles/sellerPnl";
import { useDailyStraddles } from "@/components/straddles/useDailyStraddles";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useSnapshotRecorder } from "@/hooks/useSnapshotRecorder";
import { lazyWithRetry } from "@/lib/lazyWithRetry";
import { DASH, EM_METHOD_LABEL, findATMStrike, formatDateIST, formatINR, formatNumberIN, formatPct, formatStrike, getExpiries, getMarketSession, legMid } from "@/lib/options";
import { isStrangle, parseSelection, resolvePair, selectionLabel, selectionToParams, summarisePremium, toStrikeMode, type StrikeSelection } from "@/lib/straddles";

const StraddleChart = lazyWithRetry(() => import("@/components/expiry/StraddleChart").then((m) => ({ default: m.StraddleChart })));
const IntradayView = lazyWithRetry(() => import("@/components/straddles/IntradayView"));
const DailyStraddleView = lazyWithRetry(() => import("@/components/straddles/DailyStraddleView").then((m) => ({ default: m.DailyStraddleView })));

const VIEWS = ["intraday", "daily"] as const;
type View = (typeof VIEWS)[number];
const DAY_CHOICES = [10, 20, 40];

export default function Straddles() {
  useDocumentTitle("Straddles");
  const [params, setParams] = useSearchParams();
  const symParam = canonicalSymbol(params.get("symbol"));
  const symbol = ALL_SYMBOLS.some((s) => s.value === symParam) ? symParam : "NIFTY";
  const viewParam = params.get("view");
  const view: View = VIEWS.includes(viewParam as View) ? (viewParam as View) : "intraday";
  const daysParam = Number(params.get("days"));
  const days = DAY_CHOICES.includes(daysParam) ? daysParam : 20;
  const selection = useMemo(() => parseSelection((k) => params.get(k)), [params]);

  const minute = useNow(60_000);
  const minuteKey = Math.floor(minute.getTime() / 60_000);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh the expiry list each minute (it rolls at 15:30)
  const expiries = useMemo(() => getExpiries(symbol, new Date(), 6), [symbol, minuteKey]);
  const expParam = params.get("expiry") || "";
  const expiry = expiries.some((e) => e.date === expParam) ? expParam : expiries[0]?.date ?? "";

  const update = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(params);
      for (const [k, v] of Object.entries(patch)) {
        if (v) next.set(k, v);
        else next.delete(k);
      }
      setParams(next, { replace: true });
    },
    [params, setParams],
  );
  const setSelection = useCallback((sel: StrikeSelection) => update(selectionToParams(sel)), [update]);

  const [forceSample, setForceSample] = useState(false);
  const [perLot, setPerLot] = useState(false);
  const s = useExpirySession(symbol, expiry, { forceSample });
  const recordTargets = useMemo(() => (expiry ? [{ symbol, expiry }] : []), [symbol, expiry]);
  const recorder = useSnapshotRecorder(recordTargets);

  const strikes = useMemo(() => s.chain.map((r) => r.strikePrice).filter((k) => k > 0), [s.chain]);
  const atm = useMemo(() => findATMStrike(s.chain, s.spot), [s.chain, s.spot]);
  const mode = useMemo(() => toStrikeMode(selection), [selection]);
  const a = useMemo(() => analyseStraddle(s.snaps, { expiry: s.expiry, r: s.r, q: s.q, mode }), [s.snaps, s.expiry, s.r, s.q, mode]);
  const summary = useMemo(() => summarisePremium(a.points, { values: a.vwap, basis: a.vwapBasis }), [a]);
  const seller = sellerPnlSinceOpen(summary);

  const lot = s.lotSize > 0 ? s.lotSize : NaN;
  const mult = perLot && lot > 0 ? lot : 1;
  const unit = perLot && lot > 0 ? `per lot (${lot})` : "per unit";
  const dec = perLot && lot > 0 ? 0 : 2;
  const isSample = s.mode === "sample";
  const strangle = isStrangle(selection);

  // Quotes for the builder hand-off from the latest chain, at the strikes the selection resolves to now.
  const pairNow = resolvePair(selection, atm);
  const quotes = useMemo(() => {
    const ceRow = s.chain.find((r) => r.strikePrice === pairNow.ce);
    const peRow = s.chain.find((r) => r.strikePrice === pairNow.pe);
    return {
      ce: { strike: pairNow.ce, premium: ceRow ? legMid(ceRow.ce) : NaN, ivPct: ceRow?.ce.iv },
      pe: { strike: pairNow.pe, premium: peRow ? legMid(peRow.pe) : NaN, ivPct: peRow?.pe.iv },
    };
  }, [s.chain, pairNow.ce, pairNow.pe]);

  const last = summary.last;
  const open = summary.open;
  const domain: [number, number] = [open ? Math.min(open.ts, s.window.start) : s.window.start, Math.max(s.window.end, last?.ts ?? 0)];
  const premiumNow = last?.straddle ?? (Number.isFinite(quotes.ce.premium) && Number.isFinite(quotes.pe.premium) ? quotes.ce.premium + quotes.pe.premium : NaN);
  const beLow = last ? last.peStrike - last.straddle : NaN;
  const beHigh = last ? last.strike + last.straddle : NaN;

  const daily = useDailyStraddles({ symbol, expiry, days, sampleChain: s.chainSource === "sample", spot: s.spot, enabled: view === "daily" });
  const session = getMarketSession(minute);
  const ceK = last ? last.strike : pairNow.ce;
  const peK = last ? last.peStrike : pairNow.pe;
  const pairLabel = ceK > 0 && peK > 0 ? (ceK === peK ? formatStrike(ceK) : `${formatStrike(peK)} PE / ${formatStrike(ceK)} CE`) : null;
  const phone = usePhone();
  const pills = <ExpiryPills expiries={expiries.map((e) => ({ label: formatDateIST(e.date), value: e.date, daysToExpiry: e.dte }))} value={expiry} onChange={(v) => update({ expiry: v === expiries[0]?.date ? null : v })} className="flex-1" />;
  const unitToggle = (
    <ToggleGroup type="single" size="sm" value={perLot ? "lot" : "unit"} onValueChange={(v) => v && setPerLot(v === "lot")} aria-label="Premium units">
      <ToggleGroupItem value="unit">₹/unit</ToggleGroupItem>
      <ToggleGroupItem value="lot" disabled={!(lot > 0)}>₹/lot</ToggleGroupItem>
    </ToggleGroup>
  );
  const sampleSwitch = <Switch id="straddles-sample" aria-label="Sample session" checked={forceSample || s.chainSource === "sample"} disabled={s.chainSource === "sample" && !forceSample} onCheckedChange={setForceSample} />;
  const builder = <OpenInBuilder symbol={symbol} expiry={s.expiry || expiry} ce={quotes.ce} pe={quotes.pe} lotSize={s.lotSize} sample={isSample || s.chainSource === "sample"} className={phone ? "mt-3 h-11 w-full" : undefined} />;
  const expiryDayTo = `/expiry-day?symbol=${encodeURIComponent(symbol)}`;
  const money = (v: number, d = dec) => (Number.isFinite(v) ? formatINR(v * mult, { decimals: d }) : DASH);

  return (
    <PageModeContext.Provider value={s.mode}>
      <div className="w-full space-y-3 sm:space-y-4">
        <PageBar
          title="Straddles"
          about={<p>Straddle and strangle charts for any F&amp;O symbol and expiry: combined premium with VWAP, each leg, premium against spot, a multi-strike comparison and a multi-day view from NSE bhavcopy.</p>}
          lead={
            <>
              <div className="shrink-0 max-sm:[&>button]:h-11 max-sm:[&>button]:w-full max-sm:[&>button]:rounded-pill max-sm:[&>button]:px-4">
                <SymbolSearch value={symbol} onSelect={(v) => update({ symbol: v === "NIFTY" ? null : v, expiry: null, mode: null, strike: null, ce: null, pe: null })} />
              </div>
              {phone ? null : pills}
            </>
          }
          actions={builder}
          options={(close) => (
            <div className="space-y-2">
              <SheetRow label="Premium in">{unitToggle}</SheetRow>
              <SheetRow label="Sample session">{sampleSwitch}</SheetRow>
              <Button asChild variant="outline" className="h-11 w-full gap-1.5" onClick={close}>
                <Link to={expiryDayTo}>
                  <Zap aria-hidden="true" /> Expiry day tools
                </Link>
              </Button>
            </div>
          )}
        />
        {phone ? <div className="min-h-[52px]">{pills}</div> : null}

        {s.isError ? (
          <Notice tone="error" role="alert">
            Could not load the {symbol} option chain. Retrying in the background.
          </Notice>
        ) : null}

        <Hero label="Straddle premium">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <StraddleControls selection={selection} onSelection={setSelection} strikes={strikes} atm={atm} />
            {phone ? null : (
              <div className="flex items-center gap-4">
                <label htmlFor="straddles-sample" className="flex h-9 items-center gap-2 text-body-sm">
                  {sampleSwitch} Sample session
                </label>
                {unitToggle}
              </div>
            )}
          </div>
          <div className="mt-3 grid gap-x-12 gap-y-3 lg:grid-cols-[minmax(300px,auto)_minmax(0,1fr)] lg:items-center">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[13px] font-semibold text-foreground/85">
                  {symbol} {pairLabel ?? ""} {strangle ? "strangle" : "straddle"}
                </p>
                <ModeBadge mode={s.mode} asOf={s.asOf} reason={s.reason} source={s.chainSource} />
                {recorder.recording && !isSample ? (
                  <span className="inline-flex h-5 items-center gap-1.5 text-body-sm" title="Snapshots are saved in this browser every minute while the market is open">
                    <CircleDot className="h-3.5 w-3.5 text-bearish motion-safe:animate-pulse" aria-hidden="true" /> Recording
                  </span>
                ) : null}
              </div>
              <div className="flex flex-wrap items-baseline gap-x-3">
                <p className={HERO_NUMBER} aria-label={`Premium now ${money(premiumNow)} ${unit}`}>
                  {money(premiumNow)}
                </p>
                <p className="text-[14px] font-semibold tabular-nums">
                  {Number.isFinite(summary.change) ? (
                    <>
                      {summary.change > 0 ? "+" : ""}
                      {money(summary.change)}
                      {Number.isFinite(summary.changePct) ? ` (${formatPct(summary.changePct, { decimals: 1, signed: true })})` : ""}
                      <span className="font-normal text-muted-foreground"> since open</span>
                    </>
                  ) : null}
                </p>
              </div>
              <p className="text-[13px] leading-5 text-muted-foreground">
                Call plus put, {unit}
                {last ? `, ${hhmmIST(last.ts)} IST` : Number.isFinite(premiumNow) ? ", from the chain" : ""}
              </p>
            </div>
            <BreakevenTrack low={beLow} high={beHigh} spot={last?.spot ?? s.spot} ce={ceK} pe={peK} move={strangle ? undefined : summary.impliedMove} />
          </div>

          <div className="mt-3.5 grid grid-cols-3 gap-1.5 sm:gap-2 xl:grid-cols-6">
            <HeroStat
              tone="green"
              label={phone ? "Seller P&L" : "Seller P&L since open"}
              value={Number.isFinite(seller.pnl) ? `${seller.pnl > 0 ? "+" : ""}${money(seller.pnl)}` : DASH}
              valueClass={signTone(seller.pnl)}
              sub={Number.isFinite(seller.pnlPct) ? `${formatPct(seller.pnlPct, { decimals: 1, signed: true })} of ${money(seller.open)}` : "Needs history"}
              hint="Profit or loss on a short pair opened at the first snapshot, on the same combined CE + PE prices as the premium above: opening premium minus premium now. A falling premium is a gain for the seller."
            />
            <HeroStat
              tone="purple"
              label={summary.vwapBasis === "volume" ? (phone ? "VWAP" : "Premium VWAP") : phone ? "TWAP" : "Premium TWAP"}
              value={money(summary.vwap)}
              valueClass={signTone(-summary.vsVwap)}
              sub={Number.isFinite(summary.vsVwap) ? `Premium ${summary.vsVwap < 0 ? "below" : "above"} by ${money(Math.abs(summary.vsVwap))}` : "Needs history"}
              hint="Running average of the combined premium, weighted by the rise in CE + PE volume between snapshots. Premium under VWAP is the usual short-straddle signal; above it, buyers are in control."
            />
            <HeroStat
              tone="blue"
              label="Day range"
              value={Number.isFinite(summary.low) ? `${formatNumberIN(summary.low * mult, 0)}–${formatNumberIN(summary.high * mult, 0)}` : DASH}
              valueClass="max-sm:text-[13px]"
              sub={summary.strikeChanges > 0 ? `ATM rolled ${summary.strikeChanges}×` : unit}
              hint="Lowest and highest combined premium of the session so far."
            />
            {strangle ? (
              <HeroStat tone="pink" label="CE share" value={Number.isFinite(summary.ceShare) ? formatPct(summary.ceShare * 100, { decimals: 0 }) : DASH} sub="Of the premium" hint="How much of the strangle's premium sits in the call. Above 50%, spot has drifted towards the call strike." />
            ) : (
              <HeroStat
                tone="teal"
                label="Implied move"
                value={Number.isFinite(summary.impliedMove) ? `±${formatNumberIN(summary.impliedMove, 0)}` : DASH}
                sub={Number.isFinite(summary.impliedMove) ? EM_METHOD_LABEL.straddle : undefined}
                hint={`0.85 × the straddle premium is the typical move it prices in by expiry: about half of outcomes land inside it.${Number.isFinite(summary.impliedMovePct) ? ` That is ${formatPct(summary.impliedMovePct, { decimals: 2 })} of spot.` : ""}`}
              />
            )}
            <HeroStat
              tone="indigo"
              label="Straddle IV"
              value={Number.isFinite(a.sigmaNowCalendar) ? formatPct(a.sigmaNowCalendar * 100, { decimals: 1 }) : DASH}
              sub={strangle ? "Straddles only" : Number.isFinite(a.sigmaOpenCalendar) ? `Open ${formatPct(a.sigmaOpenCalendar * 100, { decimals: 1 })}` : undefined}
              hint="Black-76 implied volatility of the CE + PE pair at one strike, in the calendar convention used across the app."
            />
            <HeroStat tone="blue" label="Spot" value={Number.isFinite(s.spot) ? formatNumberIN(s.spot, phone ? 0 : 2) : DASH} sub={!isSample && s.chainSource !== "none" ? s.chainSource.toUpperCase() : symbol} hint={`${symbol} spot${Number.isFinite(s.spot) ? `, ${formatNumberIN(s.spot, 2)}` : ""}.`} />
          </div>
          {phone ? builder : null}
        </Hero>

        {isSample ? (
          <p role="alert" className="flex items-start gap-2 px-1 text-body-sm text-muted-foreground">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            <span>
              {s.chainSource === "sample" && !forceSample
                ? `Live data is unavailable (${s.reason ?? "no source answered"}), so this page shows a simulated ${symbol} session.`
                : "Sample session on: the intraday charts come from a simulated trading day."}{" "}
              It ends on the sample option chain&apos;s prices and is not market data.
            </span>
          </p>
        ) : null}

        {s.mode === "empty" && !s.isLoading && view === "intraday" ? (
          <Notice
            action={
              <>
                <Button size="sm" variant="outline" onClick={() => update({ view: "daily" })}>
                  Daily view
                </Button>
                <Button size="sm" variant="outline" onClick={() => setForceSample(true)}>
                  <FlaskConical aria-hidden="true" /> Show a sample session
                </Button>
              </>
            }
          >
            {session === "open"
              ? "Collecting snapshots. The intraday charts start after the next two polls (about 15 to 30 seconds)."
              : `No snapshots were recorded in this browser for the ${formatDateIST(s.window.date)} session. The daily view works from the exchange's end-of-day files.`}
          </Notice>
        ) : null}

        <Tabs value={view} onValueChange={(v) => update({ view: v === "intraday" ? null : v })}>
          <TabsList aria-label="Chart period" className="max-sm:grid max-sm:w-full max-sm:grid-cols-2">
            <TabsTrigger value="intraday">Intraday</TabsTrigger>
            <TabsTrigger value="daily">Daily · bhavcopy</TabsTrigger>
          </TabsList>
          <TabsContent value="intraday" className="mt-3 space-y-3 sm:space-y-4">
            <LazyBlock label="straddle chart" className="h-[614px] sm:h-[522px]">
              <StraddleChart
                a={a}
                mult={mult}
                unit={unit}
                title={selection.kind === "atm" ? "ATM straddle (rolling)" : selectionLabel(selection)}
                subtitle={<>{selection.kind === "atm" ? "Nearest strike to spot at each snapshot" : "Strikes held through the session"}, {unit}</>}
                symbol={symbol}
                mode={s.mode}
                asOf={s.asOf}
                reason={s.reason}
                source={s.chainSource}
                loading={s.isLoading}
                window={s.window}
                onShowSample={isSample ? undefined : () => setForceSample(true)}
                emptyHint={
                  selection.kind === "atm"
                    ? undefined
                    : isSample
                      ? "The sample session lists 20 strikes either side of ATM, and at least one of these strikes is outside that range. Pick strikes from the lists above or switch to the rolling ATM."
                      : "No recorded snapshot has prices for both legs at these strikes yet. Keep this page open in market hours, pick strikes nearer spot, or switch to the rolling ATM."
                }
              />
            </LazyBlock>
            <LazyBlock label="leg charts" className="h-[1500px] xl:h-[1040px]">
              <IntradayView points={a.points} snaps={s.snaps} mult={mult} unit={unit} mode={s.mode} domain={domain} highlight={selection.kind === "fixed" ? selection.strike : undefined} />
            </LazyBlock>
          </TabsContent>
          <TabsContent value="daily" className="mt-3">
            <LazyBlock label="daily straddle" className="h-[900px]">
              <DailyStraddleView
                data={daily.data}
                loading={daily.isLoading || (view === "daily" && !daily.data && daily.fetchStatus === "fetching")}
                error={daily.isError}
                selection={selection}
                mult={mult}
                unit={unit}
                days={days}
                onDaysChange={(d) => update({ days: d === 20 ? null : String(d) })}
                symbol={symbol}
              />
            </LazyBlock>
          </TabsContent>
        </Tabs>

        <footer className="px-1 text-body-sm text-muted-foreground">
          <p>
            Data for education and research. Not investment advice. Intraday history comes from option-chain snapshots kept in this browser while a chain page is open. Daily closes come from NSE&apos;s F&amp;O bhavcopy through the local proxy. On expiry day, the{" "}
            <Link to={expiryDayTo} className="text-primary-ink underline underline-offset-2">
              Expiry day
            </Link>{" "}
            page adds theta per minute, hero-zero strikes and OI walls.
          </p>
        </footer>
      </div>
    </PageModeContext.Provider>
  );
}
