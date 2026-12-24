import { useMemo } from "react";
import { ChevronDown, Target } from "lucide-react";
import { Track, TrackEnd, toneInk } from "@/components/analytics/Hero";
import { usePhone } from "@/components/analytics/usePhone";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EM_METHOD_LABEL, formatDateIST, formatINR, formatNumberIN, formatPct } from "@/lib/options";
import { ivMoveHitRate, type SpotIvRow } from "@/lib/volatility/history";
import type { ExpectedMoveRow } from "@/lib/volatility/surface";
import { DerivedBadge, EmptyState, HelpTip, PanelHeader } from "./VolUi";
import { fmtVol } from "@/lib/volatility/format";

export interface ExpectedMoveTableProps {
  symbol: string;
  spot: number;
  rows: ExpectedMoveRow[];
  isSample: boolean;
  /** Daily spot + IV history for the hit-rate back-test. */
  hitRows: SpotIvRow[];
  hitLabel: string;
  /** The hit-rate history is the labelled sample. */
  hitIsSample?: boolean;
}

const n0 = (v: number) => formatNumberIN(v, 0);

export function ExpectedMoveTable({ symbol, spot, rows, isSample, hitRows, hitLabel, hitIsSample = false }: ExpectedMoveTableProps) {
  const hits = useMemo(() => new Map(rows.map((r) => [r.expiry, ivMoveHitRate(hitRows, Math.max(1, r.tradingDte))])), [rows, hitRows]);
  const phone = usePhone();
  const front = rows.find((r) => r.dte >= 1) ?? rows[0];

  if (rows.length === 0) {
    return (
      <Card>
        <EmptyState icon={Target} title="No expected move" body="Needs at least one expiry with a usable ATM IV and straddle." />
      </Card>
    );
  }

  // Visual band for the front expiry.
  const lo2 = front.iv2.lower;
  const hi2 = front.iv2.upper;
  return (
    <Card>
      <PanelHeader
        icon={Target}
        title={`${symbol} expected move by expiry`}
        subtitle="IV move uses log-space bounds F·e^(±kσ√T). Straddle move is 0.85 × the ATM straddle (mid prices when quotes exist)."
        right={isSample ? undefined : <DerivedBadge />}
      />
      <CardContent className="space-y-4 p-4 pt-0">
        <div>
          <p className="text-[13px] font-semibold text-foreground/85">
            {formatDateIST(front.expiry)} · {front.dte} day{front.dte === 1 ? "" : "s"}
          </p>
          <div className="flex flex-wrap items-baseline gap-x-3">
            <p className="font-num text-[34px] font-semibold leading-[42px] tracking-[-0.03em] tabular-nums sm:text-[44px] sm:leading-[52px]">±{n0(front.iv1.move)}</p>
            <p className="text-[14px] font-semibold text-[hsl(var(--tone-blue-ink))]">
              {formatPct(front.iv1.pct)} <span className="font-medium text-muted-foreground">either way ({EM_METHOD_LABEL.iv})</span>
            </p>
          </div>
          <Track
            min={lo2}
            max={hi2}
            label={`2 sigma range ${n0(lo2)} to ${n0(hi2)}, 1 sigma range ${n0(front.iv1.lower)} to ${n0(front.iv1.upper)}, straddle range ${n0(front.straddleMove.lower)} to ${n0(front.straddleMove.upper)}, spot ${n0(spot)}`}
            spans={[
              { key: "iv", from: front.iv1.lower, to: front.iv1.upper, fill: "hsl(var(--tone-blue-ink) / 0.55)" },
              { key: "st", from: front.straddleMove.lower, to: front.straddleMove.upper, fill: "hsl(var(--tone-purple-ink))" },
            ]}
            marks={[{ key: "spot", at: spot, color: "hsl(var(--primary))", shape: "bead" }]}
            ends={
              <div className="flex items-start justify-between gap-2">
                <TrackEnd name="1σ low" value={n0(front.iv1.lower)} ink={toneInk("blue")} />
                <TrackEnd align="center" name={EM_METHOD_LABEL.straddle} value={Number.isFinite(front.straddleMove.move) ? `±${n0(front.straddleMove.move)}` : "—"} ink={toneInk("purple")} />
                <TrackEnd align="right" name="1σ high" value={n0(front.iv1.upper)} ink={toneInk("blue")} />
              </div>
            }
          />
          <p className="mt-1.5 text-body-sm text-muted-foreground">
            Blue: 1σ range from IV. Purple: straddle range. The bar ends at 2σ ({n0(lo2)} and {n0(hi2)}).
          </p>
        </div>

        {phone ? (
          <ul className="overflow-hidden rounded-[14px] border border-border" aria-label="Expected move by expiry">
            {rows.map((r) => {
              const h = hits.get(r.expiry);
              return (
                <li key={r.expiry} className="border-t border-border first:border-t-0">
                  <details className="group">
                    <summary className="flex min-h-14 cursor-pointer list-none items-center gap-2 px-3 py-2 focus-visible:shadow-focus focus-visible:outline-none [&::-webkit-details-marker]:hidden">
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="font-semibold">
                            {formatDateIST(r.expiry)} <span className="font-normal text-muted-foreground">{r.dte}d</span>
                          </span>
                          <span className="font-num text-[16px] font-semibold tabular-nums">±{n0(r.iv1.move)}</span>
                        </span>
                        <span className="flex justify-between gap-2 text-[13px] tabular-nums text-muted-foreground">
                          <span>
                            {n0(r.iv1.lower)} – {n0(r.iv1.upper)}
                          </span>
                          <span>{formatPct(r.iv1.pct)}</span>
                        </span>
                      </span>
                      <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-fast group-open:rotate-180" aria-hidden="true" />
                    </summary>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 px-3 pb-3 text-[13px] tabular-nums [&_dd]:text-right [&_dt]:text-muted-foreground">
                      <dt>ATM IV</dt>
                      <dd>{fmtVol(r.atmIv)}</dd>
                      <dt>2σ range</dt>
                      <dd>
                        {n0(r.iv2.lower)} – {n0(r.iv2.upper)}
                      </dd>
                      <dt>Straddle price</dt>
                      <dd>{formatINR(r.straddle)}</dd>
                      <dt>{EM_METHOD_LABEL.straddle} move</dt>
                      <dd>{Number.isFinite(r.straddleMove.move) ? `±${n0(r.straddleMove.move)} (${formatPct(r.straddleMove.pct)})` : "—"}</dd>
                      <dt>Straddle ÷ IV move</dt>
                      <dd>{Number.isFinite(r.ratio) ? r.ratio.toFixed(2) : "—"}</dd>
                      <dt>1σ hit rate</dt>
                      <dd>{h && h.n >= 10 && Number.isFinite(h.rate) ? `${formatPct(h.rate * 100, { decimals: 0 })} (n=${h.n})` : `No history (${h?.n ?? 0})`}</dd>
                    </dl>
                  </details>
                </li>
              );
            })}
          </ul>
        ) : (
        <div className="overflow-hidden rounded-tile hairline">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Expiry</TableHead>
                <TableHead className="text-right">DTE</TableHead>
                <TableHead className="text-right">ATM IV</TableHead>
                <TableHead className="text-right">{EM_METHOD_LABEL.iv} move</TableHead>
                <TableHead className="text-right">1σ range</TableHead>
                <TableHead className="text-right">2σ range</TableHead>
                <TableHead className="text-right">Straddle</TableHead>
                <TableHead className="text-right">{EM_METHOD_LABEL.straddle} move</TableHead>
                <TableHead className="text-right">
                  <span className="inline-flex items-center gap-1">
                    Ratio <HelpTip text="Straddle move ÷ 1σ IV move. Around 0.8 is normal (0.85 × straddle ≈ the mean absolute move, which is about 0.8σ). Much higher means the straddle prices extra event risk." />
                  </span>
                </TableHead>
                <TableHead className="text-right">
                  <span className="inline-flex items-center gap-1">
                    1σ hit rate <HelpTip text={`How often the close after the same number of trading days stayed inside the 1σ IV move, using ${hitLabel}. A well-calibrated 1σ band holds about 68% of the time.`} />
                  </span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const h = hits.get(r.expiry);
                return (
                  <TableRow key={r.expiry}>
                    <TableCell className="whitespace-nowrap font-medium">{formatDateIST(r.expiry)}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.dte}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtVol(r.atmIv)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      ±{n0(r.iv1.move)} <span className="text-muted-foreground">({formatPct(r.iv1.pct)})</span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{n0(r.iv1.lower)} – {n0(r.iv1.upper)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums text-muted-foreground">{n0(r.iv2.lower)} – {n0(r.iv2.upper)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatINR(r.straddle)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {Number.isFinite(r.straddleMove.move) ? `±${n0(r.straddleMove.move)}` : "—"} <span className="text-muted-foreground">({formatPct(r.straddleMove.pct)})</span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{Number.isFinite(r.ratio) ? r.ratio.toFixed(2) : "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {h && h.n >= 10 && Number.isFinite(h.rate) ? (
                        <>
                          {formatPct(h.rate * 100, { decimals: 0 })} <span className="text-muted-foreground">n={h.n}</span>
                        </>
                      ) : (
                        <span className="text-muted-foreground" title="Fewer than 10 past windows">No history ({h?.n ?? 0})</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
        )}
        <p className="text-body-sm text-muted-foreground">
          Hit rate source: {hitLabel} ({hitRows.length} days){hitIsSample ? ", a labelled sample for illustration" : ""}. Past hit rates describe history, not the future.
        </p>
      </CardContent>
    </Card>
  );
}
