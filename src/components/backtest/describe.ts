import { WEEKDAY_SHORT, type BacktestSettings, type IntradayConfig } from "@/lib/backtest";
import { getTemplate } from "@/lib/strategyTemplates";

/** One rule of a test: what it decides, and how. */
export interface Rule {
  label: string;
  value: string;
}

/** "Short Strangle on NIFTY". */
export function testTitle(s: BacktestSettings): string {
  return `${getTemplate(s.templateId)?.name ?? "Strategy"} on ${s.symbol}`;
}

const lotText = (n: number) => `${n} lot${n === 1 ? "" : "s"}`;

/** The daily rules in the order they happen. */
export function describeRules(s: BacktestSettings): Rule[] {
  const days = s.weekdays.map((d) => WEEKDAY_SHORT[d]).join(", ");
  const strikes = { template: "Template strikes", atm: s.atmOffset ? `ATM ± ${s.atmOffset} strikes` : "ATM", delta: `${s.delta} delta`, premium: `₹${s.premium} premium` }[s.strikeMode];
  const exits: string[] = [];
  if (s.profitPct !== null) exits.push(`+${s.profitPct}%`);
  if (s.stopPct !== null) exits.push(`−${s.stopPct}%`);
  if (s.maxDaysHeld !== null) exits.push(`${s.maxDaysHeld}d held`);
  if (s.exitDte !== null) exits.push(`${s.exitDte} DTE`);
  return [
    { label: "Enter", value: s.timing === "dte" ? `${s.dte}d before expiry${days ? ` (${days})` : ""}` : days || "Every session" },
    { label: "Exit", value: exits.length ? exits.join(" or ") : "Hold to expiry" },
    { label: "Strikes", value: strikes },
    { label: "Expiry", value: s.series === "monthly" ? "Monthly" : "Nearest" },
    { label: "Period", value: s.months === 12 ? "Last 1 year" : `Last ${s.months} months` },
    { label: "Size", value: lotText(s.lots) },
  ];
}

export function describeIntraday(s: IntradayConfig): Rule[] {
  const exits: string[] = [];
  if (s.targetPct !== null) exits.push(`+${s.targetPct}%`);
  if (s.stopPct !== null) exits.push(`−${s.stopPct}%${s.stopMode === "leg" ? " per leg" : ""}`);
  return [
    { label: "Trade", value: `${s.entryTime} to ${s.exitTime}` },
    { label: "Exit early", value: exits.length ? exits.join(" or ") : "Never" },
    { label: "Re-entries", value: s.maxReentries ? `Up to ${s.maxReentries}` : "None" },
    { label: "Expiry", value: s.maxDte !== null ? `Within ${s.maxDte} days` : "Nearest" },
    { label: "Size", value: lotText(s.lots) },
  ];
}
