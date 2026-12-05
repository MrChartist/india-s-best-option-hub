/** Tradebook import: broker picker (or auto-detect), file drop, how-to per broker, and parse issues. */
import { useId, useRef, useState, type DragEvent } from "react";
import { FileUp, Info, RefreshCw, Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BROKERS, SOURCE_LABEL, parseTradebook, type BrokerId, type ParseResult } from "@/lib/journal";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { fetchTrades } from "@/lib/marketApi";
import { getActiveBroker } from "@/lib/brokerConfig";
import { parseInstrument } from "@/lib/journal/parsers/contract";
import type { JournalFill } from "@/lib/journal/types";
import type { Side } from "@/lib/options";

export interface ImportOutcome {
  result: ParseResult & { broker: BrokerId | null };
  fileName: string;
}

export function ImportPanel({ imported, onImport, onClear }: { imported: number; onImport: (o: ImportOutcome) => void; onClear: () => void }) {
  const uid = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [broker, setBroker] = useState<BrokerId | "auto">("auto");
  const [drag, setDrag] = useState(false);
  const [last, setLast] = useState<ImportOutcome | null>(null);
  const [busy, setBusy] = useState(false);

  const read = (file: File) => {
    if (file.size > 15 * 1024 * 1024) {
      setLast({ fileName: file.name, result: { source: "zerodha", fills: [], issues: [{ line: 0, message: "The file is larger than 15 MB. Export one financial year at a time." }], rows: 0, broker: null } });
      return;
    }
    setBusy(true);
    const reader = new FileReader();
    reader.onload = () => {
      const result = parseTradebook(String(reader.result ?? ""), broker);
      const outcome = { result, fileName: file.name };
      setLast(outcome);
      setBusy(false);
      if (result.fills.length) onImport(outcome);
    };
    reader.onerror = () => {
      setBusy(false);
      setLast({ fileName: file.name, result: { source: "zerodha", fills: [], issues: [{ line: 0, message: "The file could not be read." }], rows: 0, broker: null } });
    };
    reader.readAsText(file);
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDrag(false);
    const f = e.dataTransfer.files?.[0];
    if (f) read(f);
  };

  const howTo = broker === "auto" ? null : BROKERS.find((b) => b.id === broker)?.howTo;

  const activeBroker = getActiveBroker();
  const brokerId = activeBroker?.brokerId ?? "upstox";
  const isUpstox = brokerId === "upstox";
  const hasCreds = !!activeBroker && Object.keys(activeBroker.values).length > 0;

  const syncFromApi = async () => {
    setBusy(true);
    try {
      const trades = await fetchTrades();
      if (!trades.length) {
        toast.info(`No executed trades found for today in ${isUpstox ? "Upstox" : brokerId}.`);
        setBusy(false);
        return;
      }
      const fills: JournalFill[] = [];
      for (const t of trades) {
        const d = t.tradedAt ? t.tradedAt.slice(0, 10) : new Date().toISOString().slice(0, 10);
        const tm = t.tradedAt ? t.tradedAt.slice(11, 19) : "09:15:00";
        const parsed = parseInstrument(t.tradingSymbol, "auto", d) ?? {
          underlying: t.tradingSymbol.replace(/\d.*$/, "") || t.tradingSymbol,
          expiry: d,
          strike: 0,
          type: "FUT" as const,
        };
        fills.push({
          id: `${brokerId}:${t.tradeId || Math.random().toString(36).slice(2)}`,
          orderId: t.orderId,
          source: (isUpstox ? "upstox" : (brokerId === "dhan" ? "dhan" : "upstox")) as any,
          side: (t.transactionType === "BUY" ? "BUY" : "SELL") as Side,
          underlying: parsed.underlying,
          expiry: parsed.expiry,
          strike: parsed.strike,
          type: parsed.type,
          qty: Math.abs(t.quantity),
          price: t.price,
          date: d,
          ts: t.tradedAt ? new Date(t.tradedAt).getTime() : Date.now(),
          exchange: (t.exchange === "BSE" || t.exchange === "MCX" ? t.exchange : "NSE") as any,
        });
      }
      const outcome: ImportOutcome = {
        result: { source: (isUpstox ? "upstox" : "dhan") as any, fills, issues: [], rows: fills.length, broker: (isUpstox ? "upstox" : "dhan") as any },
        fileName: `${isUpstox ? "Upstox" : "Broker"} API Sync (${fills.length} trades)`,
      };
      setLast(outcome);
      onImport(outcome);
      toast.success(`Imported ${fills.length} trades directly from ${isUpstox ? "Upstox" : "broker"} API`);
    } catch (e: unknown) {
      toast.error(`Sync failed: ${e instanceof Error ? e.message : "Could not fetch trades"}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* ── Direct API Sync ── */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-control-track/60 p-3 border border-border">
        <div className="space-y-0.5">
          <p className="text-body-sm font-semibold text-foreground">Sync Live Trades from {isUpstox ? "Upstox" : "Broker"}</p>
          <p className="text-xs text-muted-foreground">
            {hasCreds
              ? `Pull today's executed trades directly from your connected ${isUpstox ? "Upstox" : brokerId} account.`
              : `Configure ${isUpstox ? "Upstox" : brokerId} credentials in Broker Settings to enable live trade sync.`}
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5"
          disabled={busy || !hasCreds}
          onClick={syncFromApi}
        >
          <RefreshCw className={busy ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} aria-hidden="true" />
          {busy ? "Syncing…" : `Sync ${isUpstox ? "Upstox" : "Broker"} Trades`}
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-[200px_minmax(0,1fr)]">
        <div className="grid content-start gap-1.5">
          <Label htmlFor={`${uid}-broker`}>Broker</Label>
          <Select value={broker} onValueChange={(v) => setBroker(v as BrokerId | "auto")}>
            <SelectTrigger id={`${uid}-broker`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">Detect automatically</SelectItem>
              {BROKERS.map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={onDrop}
          className={cn("flex flex-col items-center justify-center gap-2 rounded-tile border border-dashed px-4 py-5 text-center transition-colors duration-fast", drag ? "border-primary bg-wash-brand" : "border-separator bg-surface")}
        >
          <FileUp className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
          <p className="text-body-sm text-muted-foreground">Drop a tradebook CSV here, or</p>
          <Button size="sm" onClick={() => fileRef.current?.click()} disabled={busy}>
            {busy ? "Reading…" : "Choose CSV file"}
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv,text/plain"
            className="hidden"
            aria-label="Choose a tradebook CSV"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) read(f);
              e.target.value = "";
            }}
          />
        </div>
      </div>
      <p className="flex items-start gap-1.5 text-body-sm text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        {howTo ?? "Zerodha, Dhan, Upstox and Angel One F&O tradebooks are recognised from their column headers."} The file is read in this browser only; nothing is uploaded.
      </p>
      {last ? (
        <div role="status" className={cn("rounded-tile border px-3 py-2 text-body-sm", last.result.fills.length ? "border-bullish/30 bg-wash-profit" : "border-bearish/30 bg-wash-loss")}>
          <p className="font-semibold text-foreground">
            {last.result.fills.length
              ? `Read ${last.result.fills.length} F&O fill${last.result.fills.length === 1 ? "" : "s"} from ${last.fileName}${last.result.broker ? ` (${SOURCE_LABEL[last.result.broker]})` : ""}.`
              : `Nothing imported from ${last.fileName}.`}
          </p>
          {last.result.issues.length ? (
            <details className="mt-1">
              <summary className="cursor-pointer text-muted-foreground">
                {last.result.issues.length} row{last.result.issues.length === 1 ? "" : "s"} skipped
              </summary>
              <ul className="mt-1 max-h-40 list-disc overflow-auto pl-5 text-muted-foreground">
                {last.result.issues.slice(0, 50).map((i) => (
                  <li key={`${i.line}-${i.message}`}>{i.line ? `Line ${i.line}: ` : ""}{i.message}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}
      {imported > 0 ? (
        <div className="hairline-t flex items-center justify-between gap-2 pt-3 text-body-sm">
          <span className="text-muted-foreground">{imported} imported fills stored in this browser.</span>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-bearish">
                <Trash2 aria-hidden="true" /> Clear imports
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Clear imported trades?</AlertDialogTitle>
                <AlertDialogDescription>This removes {imported} imported fills from this browser. Tags and notes on those trades are removed too.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={onClear}>
                  Clear
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      ) : null}
    </div>
  );
}
