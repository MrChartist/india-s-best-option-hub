/**
 * OI analysis headline: where the open interest walls stand around spot. The two walls are the
 * large figures; under them, calls rise above the line and puts hang below it at every strike.
 * Point at, tap or arrow to a strike to read it and open either contract.
 */
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import type { OptionData } from "@/lib/mockData";
import { contractPath } from "@/lib/history/contractSeries";
import { formatNumberIN, MINUS } from "@/lib/options";
import { legOIChange } from "@/lib/oiUtils";
import { cn } from "@/lib/utils";
import { fmtOI, fmtOIChange, fmtRatio, fmtStrike } from "./format";
import { Hero, HERO_LABEL, HERO_NUMBER } from "./kit";
import { Segmented } from "./shared";
import { useScrub } from "./useScrub";
import { oiWalls, slotPosition } from "./wallWindow";

type Metric = "oi" | "chg";

const gapText = (strike: number, spot: number) => {
  const g = strike - spot;
  return `${g > 0 ? "+" : g < 0 ? MINUS : ""}${formatNumberIN(Math.abs(g), Math.abs(g) < 100 ? 1 : 0)}`;
};

function Wall({ side, strike, oi, spot }: { side: "CE" | "PE"; strike: number; oi: number; spot: number }) {
  const call = side === "CE";
  const ok = Number.isFinite(strike);
  // A wall that price has crossed is no longer support or resistance: name it for what it is.
  const holds = ok && (call ? strike >= spot : strike <= spot);
  const name = holds ? (call ? "Resistance" : "Support") : call ? "Call wall" : "Put wall";
  return (
    <div className={cn("min-w-0", call && "text-right")} title={`Strike with the most ${call ? "call" : "put"} open interest`}>
      <p className={cn(HERO_LABEL, call ? "text-chart-call" : "text-chart-put")}>{name}</p>
      <p className={cn(HERO_NUMBER, "max-[359px]:text-[28px]")}>{ok ? fmtStrike(strike) : "—"}</p>
      <p className="truncate text-[12px] leading-4 tabular-nums text-muted-foreground">
        {ok && spot > 0 ? `${gapText(strike, spot)} · ` : ""}
        {ok ? `${fmtOI(oi)} OI` : `No ${call ? "call" : "put"} OI`}
      </p>
    </div>
  );
}

function LegCell({ side, leg, href, strike }: { side: "CE" | "PE"; leg: OptionData["ce"]; href?: string; strike: number }) {
  const call = side === "CE";
  const body = (
    <span className="min-w-0">
      <span className={cn("flex items-baseline gap-1.5", !call && "flex-row-reverse")}>
        <span className="font-num text-[15px] font-semibold leading-5 tabular-nums">{fmtOI(leg.oi)}</span>
        <span className={cn("text-[12px] font-semibold", call ? "text-chart-call" : "text-chart-put")}>{call ? "calls" : "puts"}</span>
      </span>
      <span className="block font-num text-[12px] leading-4 tabular-nums text-muted-foreground">{fmtOIChange(legOIChange(leg))} today</span>
    </span>
  );
  const cls = cn("flex min-h-12 min-w-0 items-center justify-between gap-2 whitespace-nowrap px-2.5 sm:px-3.5", !call && "flex-row-reverse text-right");
  if (!href) return <div className={cls}>{body}</div>;
  return (
    <Link
      to={href}
      title={`Open the ${fmtStrike(strike)} ${side} contract page`}
      className={cn(cls, "transition-colors duration-fast hover:bg-foreground/[0.04] focus-visible:shadow-focus focus-visible:outline-none", call ? "rounded-l-[13px]" : "rounded-r-[13px]")}
    >
      {body}
      <span className="sr-only">{`. Open the ${fmtStrike(strike)} ${side} contract page`}</span>
      <ChevronRight className={cn("h-3.5 w-3.5 shrink-0 text-muted-foreground max-sm:hidden", !call && "rotate-180")} aria-hidden="true" />
    </Link>
  );
}

export function OiHero({
  symbol,
  expiry,
  chain,
  spot,
  maxPain,
  badges,
  highlight,
  children,
}: {
  symbol: string;
  expiry: string;
  chain: OptionData[];
  spot: number;
  maxPain: number;
  badges?: ReactNode;
  /** Strike from a link: read first. */
  highlight?: number;
  children?: ReactNode;
}) {
  const [metric, setMetric] = useState<Metric>("oi");
  const [picked, setPicked] = useState<number | null>(null);
  const { rows, atm, call, put } = useMemo(() => oiWalls(chain, spot, maxPain), [chain, spot, maxPain]);
  const strikes = useMemo(() => rows.map((r) => r.strikePrice), [rows]);
  const n = rows.length;
  const start = [picked, highlight, atm].map((k) => strikes.indexOf(k ?? NaN)).find((i) => i >= 0) ?? 0;
  const { index, props } = useScrub(n, start, (i) => setPicked(strikes[i]));
  const value = (r: OptionData, side: "ce" | "pe") => (metric === "oi" ? r[side].oi : legOIChange(r[side]) ?? 0);
  const max = Math.max(1, ...rows.flatMap((r) => [Math.abs(value(r, "ce")), Math.abs(value(r, "pe"))]));
  const oiAt = (k: number, side: "ce" | "pe") => chain.find((r) => r.strikePrice === k)?.[side].oi ?? NaN;
  const spotAt = slotPosition(strikes, spot);
  const painAt = slotPosition(strikes, maxPain);
  const row = rows[index];
  // About five strike labels, whole slots apart.
  const every = Math.max(1, Math.ceil(n / 5));
  const pcr = row && row.ce.oi > 0 ? row.pe.oi / row.ce.oi : NaN;

  const bar = (v: number, side: "ce" | "pe", wall: boolean) => (
    <span
      className={cn(
        "absolute inset-x-[12%]",
        side === "ce" ? "bottom-1/2 rounded-t-[3px] bg-chart-call" : "top-1/2 rounded-b-[3px] bg-chart-put",
        metric === "chg" ? (v < 0 ? "opacity-30" : "opacity-90") : wall ? "" : "opacity-55",
      )}
      style={{ height: `${(Math.abs(v) / max) * 50}%` }}
    />
  );

  return (
    <Hero label="Open interest walls">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-[13px] font-semibold text-foreground/85">
          {symbol}
          <span className="font-num tabular-nums text-foreground">{spot > 0 ? formatNumberIN(spot, 2, { minDecimals: 2 }) : "—"}</span>
          {badges}
        </div>
        <Segmented<Metric> label="Bars show" value={metric} onChange={setMetric} options={[{ value: "oi", label: "OI" }, { value: "chg", label: "Today" }]} />
      </div>

      <div className="mt-1.5 grid grid-cols-2 gap-3">
        <Wall side="PE" strike={put} oi={oiAt(put, "pe")} spot={spot} />
        <Wall side="CE" strike={call} oi={oiAt(call, "ce")} spot={spot} />
      </div>

      {n > 1 && row ? (
        <>
          <div
            role="slider"
            tabIndex={0}
            aria-label={`${metric === "oi" ? "Open interest" : "Open interest change today"} by strike`}
            aria-valuemin={strikes[0]}
            aria-valuemax={strikes[n - 1]}
            aria-valuenow={row.strikePrice}
            aria-valuetext={`${fmtStrike(row.strikePrice)}: calls ${fmtOI(row.ce.oi)}, ${fmtOIChange(legOIChange(row.ce))} today; puts ${fmtOI(row.pe.oi)}, ${fmtOIChange(legOIChange(row.pe))} today`}
            className="relative mt-3 h-[168px] cursor-crosshair touch-pan-y select-none rounded-[8px] focus-visible:shadow-focus focus-visible:outline-none sm:h-[210px]"
            {...props}
          >
            <div className="flex h-full">
              {rows.map((r, i) => (
                <div key={r.strikePrice} className={cn("relative h-full flex-1", i === index && "rounded-[4px] bg-foreground/[0.09]")}>
                  {bar(value(r, "ce"), "ce", r.strikePrice === call)}
                  {bar(value(r, "pe"), "pe", r.strikePrice === put)}
                </div>
              ))}
            </div>
            <span className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-foreground/25" />
            {Number.isFinite(spotAt) ? <span className="pointer-events-none absolute inset-y-0 w-0 -translate-x-1/2 border-l border-dashed border-primary" style={{ left: `${spotAt}%` }} /> : null}
            {Number.isFinite(painAt) ? <span className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[3px] bg-[hsl(var(--tone-orange-ink))] shadow-[0_0_0_2.5px_hsl(var(--card))]" style={{ left: `${painAt}%` }} /> : null}
            {Number.isFinite(spotAt) ? <span className="pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[4px] border-primary bg-card shadow-[0_0_0_2.5px_hsl(var(--card))]" style={{ left: `${spotAt}%` }} /> : null}
          </div>
          <div className="relative mt-1 h-4 font-num text-[11px] leading-4 tabular-nums text-muted-foreground" aria-hidden="true">
            {strikes.map((k, i) =>
              i % every === Math.floor((n - 1 - Math.floor((n - 1) / every) * every) / 2) ? (
                <span key={k} className="absolute -translate-x-1/2" style={{ left: `clamp(19px, ${((i + 0.5) / n) * 100}%, calc(100% - 19px))` }}>
                  {fmtStrike(k)}
                </span>
              ) : null,
            )}
          </div>

          <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-stretch rounded-[14px] border border-border">
            <LegCell side="CE" leg={row.ce} strike={row.strikePrice} href={expiry ? contractPath(symbol, expiry, row.strikePrice, "CE") : undefined} />
            <div className="flex min-w-[92px] flex-col items-center justify-center border-x border-border px-2 text-center">
              <span className="font-num text-[15px] font-semibold leading-5 tabular-nums">{fmtStrike(row.strikePrice)}</span>
              <span className="text-[11px] leading-4 tabular-nums text-muted-foreground">
                {row.strikePrice === atm ? "ATM · " : ""}PCR {fmtRatio(pcr)}
              </span>
            </div>
            <LegCell side="PE" leg={row.pe} strike={row.strikePrice} href={expiry ? contractPath(symbol, expiry, row.strikePrice, "PE") : undefined} />
          </div>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] leading-4 text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full border-[2.5px] border-primary" aria-hidden="true" /> Spot
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rotate-45 rounded-[2px] bg-[hsl(var(--tone-orange-ink))]" aria-hidden="true" /> Max pain
            </span>
            <span>{metric === "oi" ? "Calls above the line, puts below" : "OI added today; faded bars were closed"}</span>
          </p>
        </>
      ) : null}
      {children}
    </Hero>
  );
}
