import { useMemo, useState } from "react";
import { ListOrdered, Trophy, Zap } from "lucide-react";
import { Segmented } from "@/components/strategy/Segmented";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateIST, formatNumberIN, formatPct, formatStrike } from "@/lib/options";
import { hottestChains, topPremiumContracts, type FlowPrint } from "@/lib/flow";
import { usePhone } from "@/components/analytics/usePhone";
import { cn } from "@/lib/utils";
import { DerivedBadge, EmptyState, Panel } from "./FlowUi";
import { fmtRs, signClass } from "./format";
import { useOiSpurts } from "./useFlow";
import { PROXY_OFFLINE_HINT } from "@/lib/marketData/setupHelp";

/** Hottest underlyings by premium, with the call/put split. */
export function HotChains({ prints, isSample }: { prints: FlowPrint[]; isSample: boolean }) {
  const chains = useMemo(() => hottestChains(prints), [prints]);
  const max = chains[0]?.premium ?? 0;
  return (
    <Panel
      title="Hottest chains"
      icon={Trophy}
      tone="orange"
      about="Premium traded per underlying in the derived flow"
      actions={isSample ? undefined : <DerivedBadge />}
    >
      {chains.length === 0 ? (
        <EmptyState title="No flow yet">Premium per underlying appears once the tape has prints.</EmptyState>
      ) : (
        <ul className="space-y-4">
          {chains.map((c) => (
            <li key={c.symbol}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-semibold">{c.symbol}</span>
                <span className="tabular-nums">
                  <span className="font-semibold">{fmtRs(c.premium)}</span>
                  <span
                    className={cn("ml-2 text-body-sm", signClass(c.net))}
                    title="Net = (calls bought − sold) − (puts bought − sold)"
                  >
                    net {fmtRs(c.net, true)}
                  </span>
                </span>
              </div>
              <div
                className="mt-1.5 flex h-2.5 gap-[3px]"
                style={{ width: `${max > 0 ? Math.max(8, (c.premium / max) * 100) : 0}%` }}
                role="img"
                aria-label={`Calls ${formatPct(c.callShare * 100, { decimals: 0 })}, puts ${formatPct((1 - c.callShare) * 100, { decimals: 0 })}`}
              >
                <span className="h-full rounded-pill bg-bullish" style={{ width: `${(c.callShare || 0) * 100}%` }} />
                <span className="h-full flex-1 rounded-pill bg-bearish" />
              </div>
              <p className="mt-1 text-[12px] leading-4 text-muted-foreground">
                Calls {fmtRs(c.cePremium)} · Puts {fmtRs(c.pePremium)} · {formatNumberIN(c.prints)} prints
              </p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Contracts ranked by premium across the session. */
export function TopContracts({ prints, isSample }: { prints: FlowPrint[]; isSample: boolean }) {
  const phone = usePhone();
  const rows = useMemo(() => topPremiumContracts(prints, 12), [prints]);
  return (
    <Panel
      title="Top-premium contracts"
      icon={ListOrdered}
      tone="blue"
      about="Summed across every interval today"
      actions={isSample ? undefined : <DerivedBadge />}
    >
      {rows.length === 0 ? (
        <EmptyState title="No contracts yet">Contracts appear here once the tape has prints.</EmptyState>
      ) : (
        phone ? (
          <ol className="-mx-3.5 -mb-3.5 divide-y divide-border border-t border-border">
            {rows.map((r, i) => (
              <li key={r.key} className="flex items-center gap-3 px-3.5 py-2.5">
                <span className="w-4 shrink-0 font-num text-[13px] tabular-nums text-muted-foreground">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">
                    {r.symbol} <span className="tabular-nums">{formatStrike(r.strike)}</span> <span className={r.type === "CE" ? "text-bullish" : "text-bearish"}>{r.type}</span>
                  </span>
                  <span className="block truncate text-[13px] leading-5 tabular-nums text-muted-foreground">
                    {formatDateIST(r.expiry).replace(/ \d{4}$/, "")} · Vol {formatNumberIN(r.dVol)} · OI {r.dOI > 0 ? "+" : ""}
                    {formatNumberIN(r.dOI)}
                  </span>
                </span>
                <span className="shrink-0 text-right font-num tabular-nums">
                  <span className="block font-semibold">{fmtRs(r.premium)}</span>
                  <span className={cn("block text-[13px] leading-5", signClass(r.net))}>net {fmtRs(r.net, true)}</span>
                </span>
              </li>
            ))}
          </ol>
        ) : (
        <div className="-mx-5 -mb-5 border-t border-border">
          <Table className="min-w-[520px]">
            <caption className="sr-only">Top contracts by premium</caption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">#</TableHead>
                <TableHead scope="col">Contract</TableHead>
                <TableHead scope="col" className="text-right">
                  Premium
                </TableHead>
                <TableHead scope="col" className="text-right">
                  Net
                </TableHead>
                <TableHead scope="col" className="text-right">
                  Contracts
                </TableHead>
                <TableHead scope="col" className="text-right">
                  OI chg
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r, i) => (
                <TableRow key={r.key}>
                  <TableCell className="tabular-nums text-muted-foreground">{i + 1}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    <span className="font-semibold">{r.symbol}</span>{" "}
                    <span className="tabular-nums">{formatStrike(r.strike)}</span>{" "}
                    <span className={r.type === "CE" ? "text-bullish" : "text-bearish"}>{r.type}</span>
                    <span className="ml-1.5 text-muted-foreground">
                      {formatDateIST(r.expiry).replace(/ \d{4}$/, "")}
                    </span>
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{fmtRs(r.premium)}</TableCell>
                  <TableCell className={cn("text-right tabular-nums", signClass(r.net))}>
                    {fmtRs(r.net, true)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatNumberIN(r.dVol)}</TableCell>
                  <TableCell className={cn("text-right tabular-nums", signClass(r.dOI))}>
                    {r.dOI > 0 ? "+" : ""}
                    {formatNumberIN(r.dOI)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        )
      )}
    </Panel>
  );
}

const CATEGORY_VARIANT: Record<string, "bullish" | "bearish" | "info" | "warning"> = {
  "Long build-up": "bullish",
  "Short build-up": "bearish",
  "Short covering": "info",
  "Long unwinding": "warning",
};

/** NSE OI spurts (live analysis) via the proxy. */
export function OiSpurts() {
  const [type, setType] = useState<"contracts" | "underlyings">("contracts");
  const q = useOiSpurts(type);
  const rows = (q.data?.rows ?? [])
    .slice()
    .sort((a, b) => Math.abs(b.chgOiPct) - Math.abs(a.chgOiPct))
    .slice(0, 15);
  const meta = q.data?.meta;
  return (
    <Panel
      title="OI spurts"
      icon={Zap}
      tone="pink"
      about="Largest OI changes published by NSE"
      actions={
        <Segmented
          ariaLabel="OI spurts view"
          value={type}
          onChange={setType}
          options={[
            { value: "contracts", label: "Contracts" },
            { value: "underlyings", label: "Underlyings" },
          ]}
        />
      }
    >
      {q.isLoading ? (
        <div className="space-y-2" aria-busy="true">
          {["s1", "s2", "s3", "s4", "s5", "s6"].map((k) => (
            <Skeleton key={k} className="h-6 w-full" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState title="OI spurts unavailable">
          {meta?.reason ? `The proxy could not fetch NSE OI spurts (${meta.reason}). ` : "NSE returned no rows. "}
          {PROXY_OFFLINE_HINT} No sample is shown here.
        </EmptyState>
      ) : (
        <div className="space-y-2">
          <p className="text-body-sm text-muted-foreground">
            Source: NSE{meta?.stale ? " (cached copy)" : ""} via your local proxy.
          </p>
          <div className="-mx-3.5 -mb-3.5 border-t border-border sm:-mx-5 sm:-mb-5">
            <Table className="min-w-[520px]">
              <caption className="sr-only">NSE OI spurts by {type}</caption>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{type === "contracts" ? "Contract" : "Underlying"}</TableHead>
                  <TableHead scope="col" className="text-right">
                    OI
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    OI chg
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    LTP
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    Build-up
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r, i) => (
                  <TableRow key={`${r.symbol}-${r.strike ?? ""}-${r.optionType ?? ""}-${r.expiry ?? ""}-${i}`}>
                    <TableCell className="whitespace-nowrap">
                      <span className="font-semibold">{r.symbol}</span>
                      {r.strike ? <span className="ml-1 tabular-nums">{formatStrike(r.strike)}</span> : null}
                      {r.optionType ? <span className="ml-1">{r.optionType}</span> : null}
                      {r.expiry ? <span className="ml-1.5 text-muted-foreground">{r.expiry}</span> : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatNumberIN(r.latestOi)}</TableCell>
                    <TableCell className={cn("text-right tabular-nums", signClass(r.chgOi))}>
                      {formatPct(r.chgOiPct, { decimals: 1, signed: true })}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {r.ltp !== undefined ? formatNumberIN(r.ltp, 2) : "—"}
                      {r.pChange !== undefined ? (
                        <span className={cn("ml-1", signClass(r.pChange))}>
                          {formatPct(r.pChange, { decimals: 1, signed: true })}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right">
                      {r.category ? (
                        <Badge variant={CATEGORY_VARIANT[r.category] ?? "neutral"}>{r.category}</Badge>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}
    </Panel>
  );
}
