import { WEEKDAY_SHORT, type BacktestSettings, type IntradayConfig } from "@/lib/backtest";
import { getTemplate } from "@/lib/strategyTemplates";

/** "Short Strangle on NIFTY". */
export function testTitle(s: BacktestSettings): string {
  return `${getTemplate(s.templateId)?.name ?? "Strategy"} on ${s.symbol}`;
}

/** The daily rules as short plain parts, in the order they happen. */
export function describeRules(s: BacktestSettings): string[] {
  const days = s.weekdays.map((d) => WEEKDAY_SHORT[d]).join(", ");
  const strikes = { template: "Template strikes", atm: s.atmOffset ? `ATM ± ${s.atmOffset} strikes` : "ATM strikes", delta: `${s.delta} delta strikes`, premium: `₹${s.premium} premium strikes` }[s.strikeMode];
  const out = [
    s.months === 12 ? "Last 1 year" : `Last ${s.months} months`,
    s.series === "monthly" ? "Monthly expiry" : "Nearest expiry",
    s.timing === "dte" ? `Enter ${s.dte}d before${days ? ` (${days})` : ""}` : `Enter ${days || "every session"}`,
    strikes,
  ];
  if (s.profitPct !== null) out.push(`Target ${s.profitPct}%`);
  if (s.stopPct !== null) out.push(`Stop ${s.stopPct}%`);
  if (s.maxDaysHeld !== null) out.push(`Hold ${s.maxDaysHeld}d at most`);
  if (s.exitDte !== null) out.push(`Exit at ${s.exitDte} DTE`);
  if (s.profitPct === null && s.stopPct === null && s.maxDaysHeld === null && s.exitDte === null) out.push("Hold to expiry");
  out.push(`${s.lots} lot${s.lots === 1 ? "" : "s"}`);
  return out;
}

export function describeIntraday(s: IntradayConfig): string[] {
  const out = [`${s.entryTime} to ${s.exitTime}`];
  if (s.stopPct !== null) out.push(`Stop ${s.stopPct}%${s.stopMode === "leg" ? " per leg" : ""}`);
  if (s.targetPct !== null) out.push(`Target ${s.targetPct}%`);
  out.push(`${s.maxReentries} re-entr${s.maxReentries === 1 ? "y" : "ies"}`);
  if (s.maxDte !== null) out.push(`Max ${s.maxDte} DTE`);
  out.push(`${s.lots} lot${s.lots === 1 ? "" : "s"}`);
  return out;
}
