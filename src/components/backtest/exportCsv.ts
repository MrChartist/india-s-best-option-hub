import { toast } from "sonner";
import { tradesToCsv, type ResultSource, type Trade } from "@/lib/backtest";

/** Download trades as a UTF-8 CSV (with BOM for Excel). Every row carries the data source label. */
export function downloadTradesCsv(trades: Trade[], symbol: string, source: ResultSource, name: string): void {
  const csv = tradesToCsv(trades, symbol, source);
  try {
    const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success("Trades exported", { description: `${trades.length} rows · ${name}` });
  } catch {
    toast.error("Could not create the CSV file in this browser");
  }
}
