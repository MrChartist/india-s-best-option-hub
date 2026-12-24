/**
 * Expiry Day (0DTE) command centre: countdown to 15:30 IST, the live ATM straddle and its decay
 * against a constant-IV model, multi-straddle charts, hero-zero strikes, OI walls and max-pain
 * drift, NIFTY vs SENSEX, and the expiry-day rules.
 */
import { useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, ChartSpline, CircleDot, FlaskConical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ExpiryHero } from "@/components/expiry/ExpiryHero";
import { EXPIRY_TABS } from "@/components/expiry/expiryTabs";
import { ModeBadge, Notice } from "@/components/expiry/ExpiryUi";
import { PageModeContext } from "@/components/expiry/pageMode";
import { EXPIRY_SYMBOLS, analyseStraddle, expiryMetrics, hhmmIST, isExpirySymbol, oiWalls, openingATM, pickExpirySymbol, signTone, type ExpirySymbol } from "@/components/expiry/expiryMath";
import { useExpirySession, useNow } from "@/components/expiry/useExpirySession";
import { FADE_ROW, HeroStat, LazyBlock, PageBar, SheetRow, TabRow } from "@/components/oi/kit";
import { ExpiryPills } from "@/components/oi/shared";
import { usePhone } from "@/components/oi/usePhone";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useSnapshotRecorder } from "@/hooks/useSnapshotRecorder";
import { lazyWithRetry } from "@/lib/lazyWithRetry";
import {
  EM_METHOD_LABEL,
  expectedMoves,
  formatDateIST,
  formatINR,
  formatNumberIN,
  formatPct,
  formatStrike,
  getContractSpec,
  getExpiries,
  getMarketSession,
  istDateString,
  isWeeklyExpiry,
  timeToExpiryYears,
} from "@/lib/options";
import { cn } from "@/lib/utils";

const StraddleChart = lazyWithRetry(() => import("@/components/expiry/StraddleChart").then((m) => ({ default: m.StraddleChart })));
const ExpiryTabPanel = lazyWithRetry(() => import("@/components/expiry/ExpiryTabPanel"));

export default function ExpiryDay() {
  useDocumentTitle("Expiry day");
  const [params, setParams] = useSearchParams();
  const [defaults] = useState(() => pickExpirySymbol(new Date()));
  const symParam = (params.get("symbol") || "").toUpperCase();
  const symbol: ExpirySymbol = isExpirySymbol(symParam) ? symParam : defaults.symbol;
  const tabParam = params.get("tab");
  const tab = EXPIRY_TABS.find((t) => t.value === tabParam)?.value ?? "decay";
  const phone = usePhone();

  const minute = useNow(60_000);
  const dayKey = istDateString(minute);
  const minuteKey = Math.floor(minute.getTime() / 60_000);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh the expiry list each minute (it rolls at 15:30)
  const expiries = useMemo(() => getExpiries(symbol, new Date(), 4), [symbol, minuteKey]);
  const expParam = params.get("expiry") || "";
  const expiry = expiries.some((e) => e.date === expParam) ? expParam : expiries[0]?.date ?? "";
  const expIdx = expiries.findIndex((e) => e.date === expiry);
  const nextExpiry = expiries[expIdx + 1]?.date ?? "";
  const expInfo = expiries[expIdx];
  const isToday = expiry === dayKey;

  const setParam = useCallback(
    (k: string, v: string | null) => {
      const next = new URLSearchParams(params);
      if (v) next.set(k, v);
      else next.delete(k);
      if (k === "symbol") next.delete("expiry");
      setParams(next, { replace: true });
    },
    [params, setParams],
  );

  const [forceSample, setForceSample] = useState(false);
  const s = useExpirySession(symbol, expiry, { forceSample });

  const recordTargets = useMemo(() => [{ symbol, expiry }, ...(nextExpiry ? [{ symbol, expiry: nextExpiry }] : [])].filter((t) => !!t.expiry), [symbol, expiry, nextExpiry]);
  const recorder = useSnapshotRecorder(recordTargets);

  const [strikeMode, setStrikeMode] = useState<"floating" | "fixed">("floating");
  const [perLot, setPerLot] = useState(false);

  const floating = useMemo(() => analyseStraddle(s.snaps, { expiry: s.expiry, r: s.r, q: s.q }), [s.snaps, s.expiry, s.r, s.q]);
  const fixedStrike = useMemo(() => openingATM(s.snaps), [s.snaps]);
  const fixed = useMemo(
    () => (strikeMode === "fixed" && Number.isFinite(fixedStrike) ? analyseStraddle(s.snaps, { expiry: s.expiry, r: s.r, q: s.q, mode: { kind: "fixed", strike: fixedStrike } }) : null),
    [strikeMode, fixedStrike, s.snaps, s.expiry, s.r, s.q],
  );
  const a = strikeMode === "fixed" && fixed ? fixed : floating;
  const priceAt = useMemo(() => (s.mode === "sample" && s.asOf ? new Date(s.asOf) : new Date(minuteKey * 60_000)), [s.mode, s.asOf, minuteKey]);
  const metrics = useMemo(() => expiryMetrics(s.chain, { spot: s.spot, expiry: s.expiry, now: priceAt, r: s.r }), [s.chain, s.spot, s.expiry, priceAt, s.r]);
  const walls = useMemo(() => oiWalls(s.chain, s.spot, 1), [s.chain, s.spot]);

  const exchange = getContractSpec(symbol)?.exchange ?? "NSE";
  const session = getMarketSession(minute, exchange);
  const lot = s.lotSize > 0 ? s.lotSize : NaN;
  const mult = perLot && lot > 0 ? lot : 1;
  const unit = perLot && lot > 0 ? `per lot (${lot})` : "per unit";
  const dec = perLot && lot > 0 ? 0 : 2;
  const last = a.last;
  const straddleNow = last?.straddle ?? metrics.straddle;
  // The expected move always uses the floating ATM straddle, whichever strike the chart follows.
  const atmStraddleNow = floating.last?.straddle ?? metrics.straddle;
  const em = useMemo(
    () => expectedMoves({ spot: s.spot, atmIv: metrics.atmIv / 100, tYears: s.expiry ? timeToExpiryYears(s.expiry, priceAt) : NaN, straddle: atmStraddleNow }),
    [s.spot, metrics.atmIv, s.expiry, priceAt, atmStraddleNow],
  );
  const emBand = em.straddle ?? (Number.isFinite(em.iv.move) ? em.iv : null);
  const emMethod = em.straddle ? "straddle" : "iv";
  const vwapNow = a.vwap[a.vwap.length - 1];
  const vsVwap = last && Number.isFinite(vwapNow) ? last.straddle - vwapNow : NaN;
  const loading = s.isLoading;
  const isSample = s.mode === "sample";
  const weekly = expiry ? isWeeklyExpiry(symbol, expiry) : false;
  const fixedLabel = Number.isFinite(fixedStrike) ? `${formatStrike(fixedStrike)} straddle (fixed at open)` : "Fixed-strike straddle";

  const pills = <ExpiryPills expiries={expiries.map((e) => ({ label: formatDateIST(e.date), value: e.date, daysToExpiry: e.dte }))} value={expiry} onChange={(v) => setParam("expiry", v === expiries[0]?.date ? null : v)} className="flex-1" />;
  const strikeToggle = (
    <ToggleGroup type="single" size="sm" value={strikeMode} onValueChange={(v) => v && setStrikeMode(v as "floating" | "fixed")} aria-label="Straddle strike">
      <ToggleGroupItem value="floating" aria-label="Floating ATM strike">Floating ATM</ToggleGroupItem>
      <ToggleGroupItem value="fixed" aria-label="Fixed at the opening ATM strike" disabled={!Number.isFinite(fixedStrike)}>Fixed at open</ToggleGroupItem>
    </ToggleGroup>
  );
  const unitToggle = (
    <ToggleGroup type="single" size="sm" value={perLot ? "lot" : "unit"} onValueChange={(v) => v && setPerLot(v === "lot")} aria-label="Premium units">
      <ToggleGroupItem value="unit">₹/unit</ToggleGroupItem>
      <ToggleGroupItem value="lot" disabled={!(lot > 0)}>₹/lot</ToggleGroupItem>
    </ToggleGroup>
  );
  const sampleSwitch = <Switch id="expiry-sample" aria-label="Sample session" checked={forceSample || s.chainSource === "sample"} disabled={s.chainSource === "sample" && !forceSample} onCheckedChange={setForceSample} />;
  const chartsTo = `/straddles?symbol=${encodeURIComponent(symbol)}${expiry ? `&expiry=${expiry}` : ""}${strikeMode === "fixed" && Number.isFinite(fixedStrike) ? `&mode=fixed&strike=${fixedStrike}` : ""}`;

  return (
    <PageModeContext.Provider value={s.mode}>
      <div className="w-full space-y-3 sm:space-y-4">
        <PageBar
          title="Expiry day"
          about={<p>A 0DTE command centre for the NIFTY Tuesday and SENSEX Thursday weeklies: straddle decay against theory, theta per minute, hero-zero strikes, OI walls and the rules that change on expiry day.</p>}
          lead={
            <>
              <div className={cn("max-w-full", FADE_ROW)}>
                <ToggleGroup type="single" value={symbol} onValueChange={(v) => v && setParam("symbol", v)} aria-label="Index" className="w-max">
                  {EXPIRY_SYMBOLS.map((sym) => {
                    const today = getExpiries(sym, minute, 1)[0]?.date === dayKey;
                    return (
                      <ToggleGroupItem key={sym} value={sym} size="sm" className="gap-1.5 whitespace-nowrap" aria-label={`${sym}${today ? ", expires today" : ""}`}>
                        {sym}
                        {today ? <span className="h-1.5 w-1.5 rounded-full bg-warning" aria-hidden="true" /> : null}
                      </ToggleGroupItem>
                    );
                  })}
                </ToggleGroup>
              </div>
              {phone ? null : pills}
            </>
          }
          actions={
            <label htmlFor="expiry-sample" className="flex h-9 items-center gap-2 text-body-sm">
              {sampleSwitch} Sample session
            </label>
          }
          options={(close) => (
            <div className="space-y-2">
              <SheetRow label="Straddle strike">{strikeToggle}</SheetRow>
              <SheetRow label="Premium in">{unitToggle}</SheetRow>
              <SheetRow label="Sample session">{sampleSwitch}</SheetRow>
              <Button asChild variant="outline" className="h-11 w-full gap-1.5" onClick={close}>
                <Link to={chartsTo}>
                  <ChartSpline aria-hidden="true" /> Straddle charts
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

        <ExpiryHero
          symbol={symbol}
          expiry={expiry}
          type={weekly ? "weekly" : expInfo?.type}
          at={last?.ts}
          decayPct={a.decayPct}
          theoryDecayPct={a.theoryDecayPct}
          premium={Number.isFinite(straddleNow) ? formatINR(straddleNow * mult, { decimals: dec }) : "—"}
          premiumSub={
            <>
              {last ? `${formatStrike(last.strike)} strike${phone ? "" : `, ${hhmmIST(last.ts)} IST`}, ` : Number.isFinite(metrics.strike) ? `${formatStrike(metrics.strike)}, from the chain, ` : ""}
              {unit}
            </>
          }
          badges={
            <>
              <ModeBadge mode={s.mode} asOf={s.asOf} reason={s.reason} source={s.chainSource} />
              {recorder.recording && !isSample ? (
                <span className="inline-flex h-5 items-center gap-1.5 text-body-sm" title="Snapshots are saved in this browser every minute while the market is open">
                  <CircleDot className="h-3.5 w-3.5 text-bearish motion-safe:animate-pulse" aria-hidden="true" /> Recording
                </span>
              ) : null}
            </>
          }
          controls={
            phone ? null : (
              <div className="flex flex-wrap items-center gap-2">
                {strikeToggle}
                {unitToggle}
              </div>
            )
          }
        >
          <div className="mt-3.5 grid grid-cols-4 gap-1.5 sm:gap-2 xl:grid-cols-8">
            <HeroStat tone="blue" label="Spot" value={Number.isFinite(s.spot) ? formatNumberIN(s.spot, phone ? 0 : 2) : "—"} sub={!isSample && s.chainSource !== "none" ? s.chainSource.toUpperCase() : symbol} hint={`${symbol} spot${Number.isFinite(s.spot) ? `, ${formatNumberIN(s.spot, 2)}` : ""}.`} />
            <HeroStat
              tone="green"
              label={phone ? "Decayed" : "Decayed today"}
              value={Number.isFinite(a.decayPct) ? formatPct(a.decayPct * 100, { decimals: 1 }) : "—"}
              valueClass={a.decayPct > 0 ? "text-bullish" : a.decayPct < 0 ? "text-bearish" : ""}
              sub={a.open ? `From ${formatINR(a.open.straddle * mult, { decimals: dec })}` : "Needs history"}
              hint={`Share of the opening straddle premium lost so far${a.open ? ` (${formatINR(a.open.straddle * mult, { decimals: dec })} at ${hhmmIST(a.open.ts)} IST)` : ""}. Positive is good for straddle sellers. Compare it with the constant-IV model in the Decay vs theory tab.`}
            />
            <HeroStat
              tone="pink"
              label={phone ? "Theta" : "Theta / min"}
              value={Number.isFinite(a.thetaPerMin) ? formatINR(a.thetaPerMin * mult, { decimals: perLot ? 1 : phone ? 2 : 3 }) : "—"}
              valueClass="text-bearish"
              sub={unit}
              hint="Per minute. Black-76 theta of the straddle (CE + PE) per trading day ÷ the 375-minute session, at the current straddle IV. A straddle buyer loses this each minute if nothing else changes; a seller earns it."
            />
            <HeroStat
              tone="purple"
              label={a.vwapBasis === "volume" ? "VWAP" : "TWAP"}
              value={Number.isFinite(vwapNow) ? formatINR(vwapNow * mult, { decimals: phone ? 0 : dec }) : "—"}
              valueClass={signTone(-vsVwap)}
              sub={Number.isFinite(vsVwap) ? `${vsVwap < 0 ? "Below" : "Above"} by ${formatINR(Math.abs(vsVwap) * mult, { decimals: dec })}` : "Needs history"}
              hint={a.vwapBasis === "volume" ? "Volume-weighted average straddle price, weighted by the increase in CE + PE volume at the strike between snapshots. Straddle below VWAP is the usual short-straddle signal." : "No volume increments were available, so this is a time-weighted average."}
            />
            <HeroStat tone="pink" label={phone ? "In 15m" : "Next 15 min"} value={Number.isFinite(a.decayNext15) ? formatINR(-a.decayNext15 * mult, { decimals: phone && !perLot ? 1 : dec }) : "—"} valueClass="text-bearish" sub="Model decay" hint="What the model says the straddle loses in the next 15 minutes with spot and IV unchanged." />
            <HeroStat
              tone="teal"
              label={phone ? "Move" : "Expected move"}
              value={emBand ? `±${formatNumberIN(emBand.move, 0)}` : "—"}
              sub={emBand ? EM_METHOD_LABEL[emMethod] : undefined}
              hint={`${emBand ? `${formatNumberIN(emBand.lower)} to ${formatNumberIN(emBand.upper)}. ` : ""}${em.straddle && Number.isFinite(em.iv.move) ? `${EM_METHOD_LABEL.iv}: ±${formatNumberIN(em.iv.move)}. ` : ""}Straddle ×0.85 is the typical move the ATM straddle prices in by expiry (about half of outcomes land inside). IV 1σ is the one-standard-deviation band from ATM IV, about two-thirds of outcomes.`}
            />
            <HeroStat tone="orange" label="Max pain" metric="maxPain" value={Number.isFinite(walls.maxPain) ? formatStrike(walls.maxPain) : "—"} sub="Writers pay least" hint="The settlement price at which option writers would pay out the least." />
            <HeroStat tone="indigo" label="ATM IV" value={Number.isFinite(metrics.atmIv) ? formatPct(metrics.atmIv, { decimals: 1 }) : "—"} sub="This expiry" hint="Implied volatility at the ATM strike of this expiry." />
          </div>
        </ExpiryHero>

        {isSample ? (
          <p role="alert" className="flex items-start gap-2 px-1 text-body-sm text-muted-foreground">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            <span>
              {s.chainSource === "sample" && !forceSample
                ? `Live data is unavailable (${s.reason ?? "no source answered"}), so this page shows a simulated ${symbol} session.`
                : "Sample session on: the straddle, decay and flow here come from a simulated trading day."}{" "}
              It is not market data.
            </span>
          </p>
        ) : null}

        {s.mode === "empty" && !loading ? (
          <Notice
            action={
              <Button size="sm" variant="outline" onClick={() => setForceSample(true)}>
                <FlaskConical aria-hidden="true" /> Show a sample session
              </Button>
            }
          >
            {session === "open"
              ? "Collecting snapshots. The straddle chart starts after the next two polls (about 15 to 30 seconds)."
              : `No snapshots were recorded in this browser for the ${formatDateIST(s.window.date)} session. Levels here use the ${s.chainStale ? "last saved" : "latest"} chain; the intraday charts fill while this page is open in market hours.`}
          </Notice>
        ) : null}

        <LazyBlock label="straddle chart" className="h-[614px] sm:h-[522px]">
          <StraddleChart
            a={a}
            mult={mult}
            unit={unit}
            title={strikeMode === "fixed" ? fixedLabel : "ATM straddle"}
            subtitle={<>{strikeMode === "floating" ? "Nearest strike to spot at each snapshot" : "Strike fixed at the opening ATM, a tradeable position"}, {unit}</>}
            symbol={symbol}
            mode={s.mode}
            asOf={s.asOf}
            reason={s.reason}
            source={s.chainSource}
            loading={loading}
            window={s.window}
            onShowSample={isSample ? undefined : () => setForceSample(true)}
            actions={
              phone ? undefined : (
                <Button asChild size="sm" variant="outline">
                  <Link to={chartsTo}>
                    <ChartSpline aria-hidden="true" /> Straddle charts
                  </Link>
                </Button>
              )
            }
          />
        </LazyBlock>

        <Tabs value={tab} onValueChange={(t) => setParam("tab", t === "decay" ? null : t)}>
          <TabRow active={tab}>
            <TabsList className="w-max" aria-label="Expiry day tools">
              {EXPIRY_TABS.map((t) => (
                <TabsTrigger key={t.value} value={t.value}>
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </TabRow>
          <TabsContent value={tab} className="mt-3">
            <LazyBlock label="this tab" className="h-[620px] sm:h-[440px]">
              <ExpiryTabPanel tab={tab} symbol={symbol} s={s} nextExpiry={nextExpiry} priceAt={priceAt} session={session} />
            </LazyBlock>
          </TabsContent>
        </Tabs>

        <footer className="space-y-1 px-1 text-body-sm text-muted-foreground">
          {!isToday && expiry ? (
            <p>
              {symbol} does not expire today. The page tracks the {formatDateIST(expiry)} contract; switch to the index marked with a dot for today&apos;s expiry.
            </p>
          ) : null}
          <p>
            Data for education and research. Not investment advice. Straddle history comes from option-chain snapshots kept in this browser. Model values use Black-76 with the risk-free rate from market settings. Lot sizes and charge rates should be verified against the latest exchange circulars.
          </p>
        </footer>
      </div>
    </PageModeContext.Provider>
  );
}
