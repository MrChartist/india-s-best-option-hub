import { useCallback, useId, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertTriangle, BarChart3, CalendarDays, Clock, FlaskConical, FlipHorizontal2, GitCompareArrows, IndianRupee, Landmark, Layers, RefreshCw, TrendingUp, Users } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { Picker } from "@/components/analytics/Controls";
import { Later } from "@/components/analytics/Later";
import { Notice } from "@/components/analytics/SectionCard";
import { TIGHT_TABLE } from "@/components/analytics/tables";
import { usePhone } from "@/components/analytics/usePhone";
import { ParticipantsHero } from "@/components/participants/ParticipantsHero";
import { Disclosure } from "@/components/ui/section-toggle";
import { LeadLagPanel } from "@/components/participants/LeadLagPanel";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { calendarDateToIso, isoToCalendarDate } from "@/components/calculators/calcLogic";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { CashFlowBars } from "@/components/participants/CashFlowBars";
import { FiiLongTrend } from "@/components/participants/FiiLongGauge";
import { MirrorChart } from "@/components/participants/MirrorChart";
import { ParticipantExplainer } from "@/components/participants/ParticipantExplainer";
import { ParticipantTable } from "@/components/participants/ParticipantTable";
import { PositioningChart } from "@/components/participants/PositioningChart";
import {
  DerivedBadge,
  EmptyState,
  Panel,
  PanelSkeleton,
  SourceBadge,
} from "@/components/participants/ui";
import { fmtContracts, fmtContractsFull, fmtPct, toneClass } from "@/components/participants/format";
import { useCashFlows, useNiftyCloses, useParticipantsDashboard } from "@/components/participants/useParticipants";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { formatDateIST, formatTimeIST, isValidIsoDate, nowIST, tradingDayOnOrBefore } from "@/lib/options";
import { PUBLISH_WINDOW, latestExpectedDate, minPickerDate, publishState } from "@/lib/participantsApi";
import { cn } from "@/lib/utils";

const WINDOWS = ["20", "30", "60", "90", "250"] as const;
type WindowDays = (typeof WINDOWS)[number];
const WINDOW_LABEL: Record<WindowDays, string> = { "20": "20D", "30": "30D", "60": "60D", "90": "90D", "250": "1Y" };

/**
 * The fetch error as a parenthetical for the sample-data banner, or "" when it only repeats what the
 * banner already says (for example "Participant data could not be loaded from NSE").
 */
function sampleReasonDetail(reason: string | null | undefined): string {
  const r = (reason ?? "").trim().replace(/\.$/, "");
  if (!r || /could not be loaded|unavailable|failed to load/i.test(r)) return "";
  return ` (reason: ${r})`;
}

export default function Participants() {
  useDocumentTitle("FII / DII positioning");
  const [params, setParams] = useSearchParams();
  const dateInputId = useId();
  const phone = usePhone();
  const [dateOpen, setDateOpen] = useState(false);
  const [snapNote, setSnapNote] = useState<string | null>(null);

  const today = nowIST().date;
  const dateParam = params.get("date");
  const date = dateParam && isValidIsoDate(dateParam) && dateParam <= today ? dateParam : null;
  const daysParam = params.get("days");
  const days: WindowDays = (WINDOWS as readonly string[]).includes(daysParam ?? "") ? (daysParam as WindowDays) : "30";

  const setParam = useCallback(
    (key: string, value: string | null) => {
      const next = new URLSearchParams(params);
      if (value === null) next.delete(key);
      else next.set(key, value);
      setParams(next, { replace: true });
    },
    [params, setParams],
  );

  const q = useParticipantsDashboard(date, Number(days));
  const cash = useCashFlows();
  const d = q.data;

  const pub = publishState();
  const minDate = useMemo(() => minPickerDate(), []);
  const maxDate = useMemo(() => latestExpectedDate(), []);

  /** Native date input: weekends and holidays snap back to the previous trading day. */
  const pickDate = (value: string) => {
    if (!value || !isValidIsoDate(value)) {
      setSnapNote(null);
      setParam("date", null);
      return;
    }
    const clamped = value > maxDate ? maxDate : value < minDate ? minDate : value;
    const trading = tradingDayOnOrBefore(clamped);
    setSnapNote(
      trading !== value
        ? `${formatDateIST(value)} has no report (holiday, weekend or not yet published). Showing ${formatDateIST(trading)}.`
        : null,
    );
    setParam("date", trading === maxDate ? null : trading);
  };

  const fii = d?.views.find((v) => v.participant === "FII");
  const fiiFut = fii?.products.futIdx;
  const nifty = useNiftyCloses(d?.series ?? [], d?.historyMode ?? null);

  const refresh = () => {
    void q.refetch();
    void cash.refetch();
  };

  const shownDate = date ?? d?.date;
  /* The app's date picker: "16 Oct 2026" like everywhere else, not the browser's locale order. */
  const datePicker = (
    <Popover open={dateOpen} onOpenChange={setDateOpen}>
      <span id={`${dateInputId}-label`} className="sr-only">
        Report date
      </span>
      <PopoverTrigger asChild>
        <button
          id={dateInputId}
          type="button"
          aria-haspopup="dialog"
          aria-labelledby={`${dateInputId}-label ${dateInputId}`}
          aria-describedby={snapNote ? `${dateInputId}-note` : undefined}
          className="inline-flex h-9 min-w-[150px] items-center justify-between gap-2 rounded-pill border border-border px-3.5 font-num text-[14px] font-semibold tabular-nums transition-[border-color,box-shadow] duration-fast hover:border-foreground/30 focus-visible:shadow-focus focus-visible:outline-none data-[state=open]:border-primary max-md:flex-1 [@media(pointer:coarse)]:h-11"
        >
          {shownDate ? formatDateIST(shownDate) : "Pick a date"}
          <CalendarDays className="h-4 w-4 text-primary-ink" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align={phone ? "start" : "end"} className="menu-sheet w-auto p-0" aria-label="Report date calendar">
        <Calendar
          mode="single"
          selected={isoToCalendarDate(shownDate) ?? undefined}
          defaultMonth={isoToCalendarDate(shownDate ?? maxDate) ?? undefined}
          onSelect={(day) => {
            const iso = calendarDateToIso(day);
            if (!iso) return;
            pickDate(iso);
            setDateOpen(false);
          }}
          disabled={[{ before: isoToCalendarDate(minDate) ?? new Date(0) }, { after: isoToCalendarDate(maxDate) ?? new Date() }]}
          weekStartsOn={1}
          initialFocus
        />
        <div className="space-y-2 border-t border-border px-3 py-2.5">
          <Button
            variant="outline"
            size="sm"
            className="w-full rounded-pill [@media(pointer:coarse)]:h-11"
            disabled={!date}
            onClick={() => {
              pickDate("");
              setDateOpen(false);
            }}
          >
            Latest report
          </Button>
          <p className="max-w-[250px] text-[13px] leading-5 text-muted-foreground">Dates in IST. Weekends and holidays snap to the previous report.</p>
        </div>
      </PopoverContent>
    </Popover>
  );
  const desktopWindow = (
    <ToggleGroup type="single" value={days} onValueChange={(v) => v && setParam("days", v === "30" ? null : v)} aria-label="History window">
      {WINDOWS.map((w) => (
        <ToggleGroupItem key={w} value={w} size="sm">
          {WINDOW_LABEL[w]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
  const refreshButton = (
    <Button variant="outline" size="sm" className={cn(phone && "h-11 w-11 shrink-0 rounded-full p-0")} onClick={refresh} disabled={q.isFetching} aria-label="Refresh data">
      <RefreshCw className={cn(q.isFetching && "animate-spin motion-reduce:animate-none")} aria-hidden="true" />
      {phone ? null : "Refresh"}
    </Button>
  );

  return (
    <div className="w-full space-y-3 sm:space-y-4">
      <PageHeader
        icon={Landmark}
        title="FII / DII positioning"
        variant="compact"
        description={
          <>
            <p>
              Who holds which side of NSE F&amp;O: participant-wise open interest and volume for FIIs, DIIs, prop desks
              and clients, with FII index-futures long %, its 1-year percentile, the next-day NIFTY link, the Client vs
              FII mirror and cash-market flows.
            </p>
            {d?.mode === "sample" ? (
              <p className="text-foreground">
                NSE participant files could not be loaded{sampleReasonDetail(d.reason)}: every F&amp;O number on this
                page is simulated for illustration. Start the proxy and refresh for the real files.
              </p>
            ) : null}
          </>
        }
        source={d ? <SourceBadge mode={d.mode} detail={d.reason} /> : null}
        actions={phone ? undefined : <>{datePicker}{desktopWindow}{refreshButton}</>}
      />
      {phone ? (
        <div className="flex items-center gap-2">
          {datePicker}
          <Picker label="History window" value={days} onChange={(v) => setParam("days", v === "30" ? null : v)} options={WINDOWS.map((w) => ({ value: w, label: WINDOW_LABEL[w] }))} className="w-[84px] shrink-0" />
          {refreshButton}
        </div>
      ) : null}
      {snapNote ? (
        <p id={`${dateInputId}-note`} role="status" className="text-[13px] leading-5 text-muted-foreground">
          {snapNote}
        </p>
      ) : null}

      {q.isError && !d ? (
        <EmptyState
          icon={<AlertTriangle className="h-6 w-6" aria-hidden="true" />}
          title="Could not load participant data"
          action={
            <Button size="sm" onClick={refresh}>
              Try again
            </Button>
          }
        >
          Something went wrong while building the page. Please try again.
        </EmptyState>
      ) : null}

      {q.isError && !d ? null : <ParticipantsHero views={d?.views} date={d?.date} />}

      {/* Publication status, under the headline so nothing above it moves when the file loads. */}
      {d && (d.awaitingPublication || (!date && pub !== "published" && pub !== "non-trading-day" && d.date < today)) ? (
        <Notice icon={Clock} tone="blue" role="status">
          <span className="font-semibold text-foreground">Today&apos;s file is not out yet.</span> NSE usually publishes it between {PUBLISH_WINDOW.fromHour}:00 and {PUBLISH_WINDOW.toHour}:00 IST
          {pub === "in-window" ? "; refresh in a few minutes" : ""}. Showing {formatDateIST(d.date)}.
        </Notice>
      ) : null}
      {d && d.fellBack && !d.awaitingPublication && d.mode !== "sample" ? (
        <Notice icon={CalendarDays} tone="orange" role="status">
          No participant file was found for {date ? formatDateIST(date) : "that date"}. Showing the closest earlier session, {formatDateIST(d.date)}.
        </Notice>
      ) : null}

      {!d ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <PanelSkeleton height={260} label="Loading FII long trend" />
          <PanelSkeleton height={260} label="Loading participant table" />
        </div>
      ) : (
        <>
          <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <Panel
              id="fii-long"
              title="FII long % trend"
              icon={TrendingUp}
              tone="blue"
              about="Share of FII index-futures positions that are long: long ÷ (long + short). Below 10% or above 90% is an extreme."
              actions={d.historyMode === "sample" ? null : <DerivedBadge />}
            >
              <FiiLongTrend longPct={fiiFut?.longPct ?? NaN} series={d.series} date={d.date} />
            </Panel>

            <Panel
              id="fii-stats"
              icon={Layers}
              tone="purple"
              title="FII summary by segment"
              about="Open interest and day volume, contracts"
              actions={d.mode !== "sample" && d.fiiStatsDerived ? <DerivedBadge /> : null}
            >
              {d.fiiStats.length === 0 ? (
                <p className="text-[13px] leading-5 text-muted-foreground">No FII row in this file.</p>
              ) : (
                <div className="-mx-3.5 border-y border-border sm:-mx-5">
                  <Table className={TIGHT_TABLE}>
                    <caption className="sr-only">FII open interest and volume by segment</caption>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Segment</TableHead>
                        <TableHead className="text-right">Net OI</TableHead>
                        <TableHead className="text-right">Long %</TableHead>
                        <TableHead className="text-right">Net vol</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {d.fiiStats.map((s) => {
                        const isPut = s.segment === "Index Puts";
                        return (
                          <TableRow key={s.segment}>
                            <TableCell className="whitespace-nowrap font-medium">{s.segment}</TableCell>
                            <TableCell
                              className={cn("text-right font-num tabular-nums", toneClass(isPut ? -s.netOi : s.netOi))}
                              title={fmtContractsFull(s.netOi, true)}
                            >
                              {fmtContracts(s.netOi, true)}
                            </TableCell>
                            <TableCell className="text-right font-num tabular-nums">{fmtPct(s.longPct, 1)}</TableCell>
                            <TableCell
                              className={cn(
                                "text-right font-num tabular-nums",
                                s.netVol === null ? "text-muted-foreground" : toneClass(isPut ? -s.netVol : s.netVol),
                              )}
                              title={s.netVol === null ? "Volume file unavailable" : fmtContractsFull(s.netVol, true)}
                            >
                              {s.netVol === null ? "—" : fmtContracts(s.netVol, true)}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
              <p className="mt-2 text-[13px] leading-5 text-muted-foreground">
                Net vol is contracts bought minus sold on the day. Put rows are coloured by direction: net long puts is
                bearish.
              </p>
            </Panel>
          </div>

          <Later height={phone ? 640 : 400}>
          <Panel
            id="participant-table"
            icon={Users}
            tone="teal"
            title="Participant-wise positions"
            about={`All four participants, ${formatDateIST(d.date)}${d.prevOi.length ? ` · change vs ${formatDateIST(d.prevOi[0].date)}` : ""}`}
          >
            <ParticipantTable views={d.views} vol={d.vol} volMode={d.volMode} oiRowsForCheck={d.oi} />
          </Panel>
          </Later>

          <div className="grid gap-4 xl:grid-cols-2">
            <Later height={phone ? 850 : 620}>
            <Panel
              id="fii-options"
              icon={BarChart3}
              tone="orange"
              title="FII index options"
              about="Calls and puts, long vs short"
              actions={d.mode === "sample" ? null : <DerivedBadge />}
            >
              <PositioningChart views={d.views} history={d.history} initialParticipant="FII" fixed />
            </Panel>
            </Later>
            <Later height={phone ? 900 : 660}>
            <Panel
              id="pro-positioning"
              icon={BarChart3}
              tone="pink"
              title="Pro and other participants"
              about="Prop desks by default; switch to compare"
              actions={d.mode === "sample" ? null : <DerivedBadge />}
            >
              <PositioningChart views={d.views} history={d.history} initialParticipant="Pro" />
            </Panel>
            </Later>
          </div>

          <Later height={phone ? 650 : 560}>
          <Panel
            id="mirror"
            icon={FlipHorizontal2}
            tone="indigo"
            title="Client vs FII mirror"
            about={`Net index positions over the last ${d.series.length} sessions`}
            actions={
              // The header carries the page's source; only flag history that comes from somewhere else.
              d.historyMode === "sample" || d.historyMode === d.mode ? null : (
                <SourceBadge
                  mode={d.historyMode}
                  label={`${d.series.length}D history`}
                  detail={`${d.storedDays} day${d.storedDays === 1 ? "" : "s"} saved in this browser. The proxy serves up to 60 days; older days come from your saved copy.`}
                />
              )
            }
          >
            <MirrorChart series={d.series} />
          </Panel>
          </Later>

          <Later height={phone ? 700 : 520}>
          <Panel
            id="lead-lag"
            icon={GitCompareArrows}
            tone="purple"
            title="Is FII positioning extreme, and does it lead NIFTY?"
            about={`FII index-futures long % percentile and next-day NIFTY correlation over ${WINDOW_LABEL[days]} (${d.series.length} sessions)`}
            actions={
              d.historyMode === "sample" ? null : (
                <DerivedBadge note="Computed in the browser from NSE participant files and NIFTY daily closes." />
              )
            }
          >
            <LeadLagPanel
              series={d.series}
              closes={nifty.data?.data ?? null}
              closesLoading={nifty.isLoading && nifty.fetchStatus !== "idle"}
              windowLabel={WINDOW_LABEL[days]}
            />
          </Panel>
          </Later>
        </>
      )}

      <Later height={phone ? 850 : 760}>
      <Panel
        id="cash-flows"
        icon={IndianRupee}
        tone="teal"
        title="Cash market: FII / DII flows"
        about="Net buying (+) or selling (−) of shares, ₹ crore"
        actions={
          cash.data && cash.data.mode !== "sample" && cash.data.mode !== d?.mode ? (
            <SourceBadge
              mode={cash.data.mode}
              label={cash.data.mode === "live" ? "NSE · saved daily" : undefined}
              detail={cash.data.reason}
            />
          ) : null
        }
      >
        {cash.isLoading ? (
          <PanelSkeleton height={240} label="Loading cash flows" />
        ) : cash.data ? (
          <>
            {cash.data.mode === "sample" && d?.mode !== "sample" ? (
              <Notice icon={FlaskConical} tone="orange" className="mb-3">
                Sample data: the FII / DII feed is unavailable and nothing is saved in this browser yet. These flows are simulated.
              </Notice>
            ) : null}
            <CashFlowBars days={cash.data.data} isSample={cash.data.mode === "sample"} />
          </>
        ) : (
          <EmptyState title="No cash-flow data">The FII / DII feed did not respond.</EmptyState>
        )}
      </Panel>
      </Later>

      <Disclosure section="participants-explainer" summary="How to read this page">
        <div id="learn" className="rounded-[20px] border border-border bg-card p-4">
          <ParticipantExplainer />
        </div>
      </Disclosure>

      <footer className="space-y-1 pb-4 text-[13px] leading-5 text-muted-foreground">
        <p>
          Source: NSE Clearing participant-wise OI and volume files (published after the close, usually{" "}
          {PUBLISH_WINDOW.fromHour}:00–{PUBLISH_WINDOW.toHour}:00 IST) and NSE provisional FII / DII cash data. Latest
          expected file: {formatDateIST(latestExpectedDate())}. Page checked at {formatTimeIST(new Date())}.
        </p>
        <p className="font-medium">Data for education and research. Not investment advice.</p>
      </footer>
    </div>
  );
}
