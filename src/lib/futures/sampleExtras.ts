/**
 * SAMPLE data for the Futures page's scanner and intraday chart, used only when the page is in
 * sample mode (NSE unreachable and nothing saved). Deterministic; labelled "Sample" on the page.
 */
import { toISTDate } from "@/lib/options";
import { seededRandom } from "@/lib/screener/sample";
import { STATIC_FNO_STOCKS } from "@/lib/screener/universe";
import { STOCK_FUTURES } from "./api";
import { buildFuturesView } from "./model";
import { SAMPLE_SESSIONS, sampleFuturesHistory } from "./sample";
import { scanRowFromView, type ScanRow } from "./scan";
import type { IntradayCandle } from "./vwap";

const OVERVIEW = new Set(STOCK_FUTURES);
/** Shorter history for stocks outside the overview: only the last two sessions are used. */
const SCAN_SESSIONS = 25;

/**
 * Scanner rows for the sample F&O stock list. Stocks in the overview use the overview's exact
 * sample history so both tables agree; the rest use a shorter (faster) history.
 */
export function sampleScan(end: string, symbols: readonly string[] = STATIC_FNO_STOCKS): ScanRow[] {
  const out: ScanRow[] = [];
  for (const symbol of symbols) {
    const h = sampleFuturesHistory(symbol, end, OVERVIEW.has(symbol) ? SAMPLE_SESSIONS : SCAN_SESSIONS);
    const last = h[h.length - 1];
    if (!last) continue;
    const row = scanRowFromView(buildFuturesView(last, h[h.length - 2] ?? null));
    if (row) out.push(row);
  }
  return out;
}

/**
 * Same rows as `sampleScan`, computed in small chunks that yield to the browser between them,
 * so the page stays responsive while about 200 sample histories are generated.
 */
export async function sampleScanAsync(
  end: string,
  symbols: readonly string[] = STATIC_FNO_STOCKS,
  chunk = 12,
): Promise<ScanRow[]> {
  const out: ScanRow[] = [];
  for (let i = 0; i < symbols.length; i += chunk) {
    out.push(...sampleScan(end, symbols.slice(i, i + chunk)));
    if (i + chunk < symbols.length) await new Promise<void>((r) => setTimeout(r, 0));
  }
  return out;
}

function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * One sample session of 5-minute candles (09:15 to 15:30 IST) that closes at `close`, with a
 * U-shaped volume profile.
 */
export function sampleIntraday(symbol: string, date: string, close: number, stepMin = 5): IntradayCandle[] {
  if (!(close > 0)) return [];
  const start = toISTDate(date, "09:15").getTime() / 1000;
  if (!Number.isFinite(start)) return [];
  const n = Math.floor(375 / stepMin);
  const rnd = seededRandom(hash(`${symbol}|${date}`));
  const vol = 0.0016 * Math.sqrt(stepMin / 5);
  const closes: number[] = new Array(n);
  closes[n - 1] = close;
  for (let i = n - 2; i >= 0; i--) closes[i] = closes[i + 1] / Math.exp((rnd() - 0.5) * 2 * vol);
  const baseVol = 2000 + rnd() * 8000;
  return closes.map((c, i) => {
    const open = i === 0 ? c * (1 + (rnd() - 0.5) * vol) : closes[i - 1];
    const wick = c * vol * rnd();
    const u = (i / (n - 1)) * 2 - 1;
    const r2 = (x: number) => Math.round(x * 100) / 100;
    return {
      time: start + i * stepMin * 60,
      open: r2(open),
      high: r2(Math.max(open, c) + wick),
      low: r2(Math.min(open, c) - wick),
      close: r2(c),
      volume: Math.round(baseVol * (0.6 + 1.4 * u * u) * (0.7 + rnd() * 0.6)),
    };
  });
}
