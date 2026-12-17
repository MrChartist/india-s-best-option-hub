/**
 * "Import today's trades from Dhan": reads Dhan's trade book (read-only, through the proxy's trades
 * endpoint), shows a preview of what is new and what the journal already holds (order id + trade id,
 * which also matches a Dhan CSV export of the same fills), and adds only the new fills on confirm.
 */
import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { brokerAsOfLabel, brokerTradesToFills, dedupeBrokerFills, fetchBrokerTrades } from "@/lib/brokerPortfolio";
import { DhanProxyError } from "@/lib/dhanProxyClient";
import type { JournalFill } from "@/lib/journal";
import { formatINR, formatNumberIN, formatStrike, formatTimeIST, istDateString } from "@/lib/options";

interface Preview {
  fresh: JournalFill[];
  duplicates: JournalFill[];
  skipped: number;
  asOf: number;
}

export interface BrokerTradesImportProps {
  existing: JournalFill[];
  onImport: (fills: JournalFill[], info: { duplicates: number; asOf: number }) => void;
  /** Test seam. */
  fetchTrades?: typeof fetchBrokerTrades;
  today?: string;
}

function contractLabel(f: JournalFill): string {
  return f.type === "FUT" ? `${f.underlying} ${f.expiry} FUT` : `${f.underlying} ${f.expiry} ${formatStrike(f.strike)} ${f.type}`;
}

export function BrokerTradesImport({ existing, onImport, fetchTrades = fetchBrokerTrades, today }: BrokerTradesImportProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);

  const load = async () => {
    setBusy(true);
    setError(null);
    try {
      const reading = await fetchTrades();
      const day = today ?? istDateString();
      const { fills, skipped } = brokerTradesToFills(reading.data, day);
      const { fresh, duplicates } = dedupeBrokerFills(existing, fills);
      setPreview({ fresh, duplicates, skipped, asOf: reading.asOf });
    } catch (e) {
      setError(e instanceof DhanProxyError && e.status === 401 ? "Connect Dhan in Broker settings to import trades." : e instanceof Error ? e.message : "Could not read Dhan's trade book.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <Button type="button" variant="outline" size="sm" onClick={load} disabled={busy}>
        {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Download aria-hidden="true" />}
        Import today&apos;s trades from Dhan
      </Button>
      {error && (
        <p role="alert" className="text-body-sm text-bearish">
          {error}
        </p>
      )}
      <AlertDialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <AlertDialogContent className="max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>Today&apos;s Dhan trades</AlertDialogTitle>
            <AlertDialogDescription>
              {preview && (
                <>
                  {preview.fresh.length} new fill{preview.fresh.length === 1 ? "" : "s"}
                  {preview.duplicates.length > 0 && `, ${preview.duplicates.length} already in the journal (same order and trade id) will be skipped`}
                  {preview.skipped > 0 && `, ${preview.skipped} equity or unreadable fill${preview.skipped === 1 ? "" : "s"} left out`}. {brokerAsOfLabel(preview.asOf)}.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {preview && preview.fresh.length + preview.duplicates.length > 0 && (
            <ul className="max-h-64 space-y-1 overflow-y-auto text-body-sm" aria-label="Trades to import">
              {[...preview.fresh.map((f) => ({ f, dup: false })), ...preview.duplicates.map((f) => ({ f, dup: true }))].map(({ f, dup }) => (
                <li key={f.id} className={dup ? "flex justify-between gap-2 text-muted-foreground line-through" : "flex justify-between gap-2"} data-dup={dup || undefined}>
                  <span className="min-w-0 truncate">
                    <span className={f.side === "BUY" ? "text-bullish" : "text-bearish"}>{f.side}</span> {contractLabel(f)}
                  </span>
                  <span className="shrink-0 font-num">
                    {formatNumberIN(f.qty)} @ {formatINR(f.price, { decimals: 2 })}
                    {f.ts ? ` · ${formatTimeIST(f.ts)}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={!preview || preview.fresh.length === 0}
              onClick={() => {
                if (preview && preview.fresh.length) onImport(preview.fresh, { duplicates: preview.duplicates.length, asOf: preview.asOf });
                setPreview(null);
              }}
            >
              {preview && preview.fresh.length ? `Import ${preview.fresh.length} fill${preview.fresh.length === 1 ? "" : "s"}` : "Nothing new"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
