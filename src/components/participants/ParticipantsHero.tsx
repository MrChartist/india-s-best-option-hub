/** The FII / DII headline: how much of the FII index-futures book is long, and who holds the other side. */
import { Hero, HeroStat, HeroStats, toneInk } from "@/components/analytics/Hero";
import { formatDateIST } from "@/lib/options";
import { PARTICIPANTS, ZONE_TEXT, classifyLongPct, type ParticipantView } from "@/lib/participantsApi";
import { LongShortBar } from "./LongShortBar";
import { arrow, fmtContracts, fmtPct, toneClass } from "./format";

const ZONE_INK = { bullish: "hsl(var(--bullish))", bearish: "hsl(var(--bearish))", warning: toneInk("orange"), neutral: toneInk("slate") } as const;

export function ParticipantsHero({ views, date }: { views: ParticipantView[] | undefined; date: string | undefined }) {
  const loading = !views;
  const fii = views?.find((v) => v.participant === "FII");
  const client = views?.find((v) => v.participant === "Client");
  const fut = fii?.products.futIdx;
  const zone = ZONE_TEXT[classifyLongPct(fut?.longPct ?? NaN)];
  const change = fut?.change?.longPct;
  const onDay = (v: number | undefined) => (v !== undefined && Number.isFinite(v) ? `${arrow(v)} ${fmtContracts(v, true)} on day`.trim() : "No prior day");

  return (
    <Hero
      name="FII index futures positioning"
      busy={loading}
      label={
        <>
          <span>FIIs long in index futures</span>
          <span className="font-medium text-muted-foreground">{date ? formatDateIST(date) : ""}</span>
        </>
      }
      value={fut && Number.isFinite(fut.longPct) ? fmtPct(fut.longPct, 1) : "—"}
      aside={
        loading ? (
          <span className="text-muted-foreground">Loading…</span>
        ) : (
          <>
            <span style={{ color: ZONE_INK[zone.tone] }}>{zone.label}</span>{" "}
            {change !== undefined && Number.isFinite(change) ? <span className={`font-num text-[13px] tabular-nums ${toneClass(change)}`}>{`${arrow(change)} ${fmtPct(change, 2, true).replace("%", " pts")}`.trim()}</span> : null}
            <span className="hidden text-[13px] font-medium text-muted-foreground lg:block">{zone.note}</span>
          </>
        )
      }
      visual={
        <div>
          <div className="flex justify-between pl-[50px] text-[11px] font-semibold uppercase leading-4 tracking-[0.05em]" aria-hidden="true">
            <span className="text-bullish">Long</span>
            <span className="text-bearish">Short</span>
          </div>
          <ul className="mt-1 space-y-1.5" aria-label="Index futures, long and short by participant">
            {PARTICIPANTS.map((p) => {
              const pct = views?.find((v) => v.participant === p)?.products.futIdx.longPct ?? NaN;
              return (
                <li key={p} className="grid grid-cols-[42px_36px_minmax(0,1fr)] items-center gap-2 text-[13px] leading-5" aria-label={`${p}: ${Number.isFinite(pct) ? `${fmtPct(pct, 1)} long, ${fmtPct(100 - pct, 1)} short` : "no data"}`}>
                  <span className="font-semibold">{p}</span>
                  <span className="font-num font-semibold tabular-nums text-bullish">{Number.isFinite(pct) ? fmtPct(pct, 0) : "—"}</span>
                  <LongShortBar pct={pct} />
                </li>
              );
            })}
          </ul>
        </div>
      }
    >
      <HeroStats>
        <HeroStat tone="blue" label="FII futures" value={fut ? fmtContracts(fut.net, true) : "—"} valueClassName={fut ? toneClass(fut.net) : undefined} sub={onDay(fut?.change?.net)} hint="FII net index futures: long contracts minus short contracts." />
        <HeroStat
          tone="teal"
          label="Client fut"
          value={client ? fmtContracts(client.products.futIdx.net, true) : "—"}
          valueClassName={client ? toneClass(client.products.futIdx.net) : undefined}
          sub={onDay(client?.products.futIdx.change?.net)}
          hint="Client net index futures: retail, HNIs and everyone else trading through a broker."
        />
        <HeroStat tone="purple" label="FII calls" value={fii ? fmtContracts(fii.products.optIdxCall.net, true) : "—"} valueClassName={fii ? toneClass(fii.products.optIdxCall.net) : undefined} sub={fii ? `${fmtPct(fii.products.optIdxCall.longPct, 1)} long` : "—"} hint="FII net index calls: long contracts minus short contracts." />
        <HeroStat
          tone="orange"
          label="FII puts"
          value={fii ? fmtContracts(fii.products.optIdxPut.net, true) : "—"}
          valueClassName={fii ? toneClass(-fii.products.optIdxPut.net) : undefined}
          sub={fii ? `${fmtPct(fii.products.optIdxPut.longPct, 1)} long` : "—"}
          hint="FII net index puts. Shown red when FIIs are net long puts, since buying puts is a bearish or hedging position."
        />
      </HeroStats>
    </Hero>
  );
}
