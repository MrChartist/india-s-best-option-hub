import { describe, expect, it } from "vitest";
import { getExpiries, monthlyExpiryDates, toISTDate } from "@/lib/options";
import { STATIC_FNO_STOCKS } from "@/lib/screener/universe";

/** The previous implementation, kept here as the reference the cached helper must match. */
function reference(symbol: string, fromIso: string, toIso: string): string[] {
  if (!(fromIso <= toIso)) return [];
  const out = new Set<string>();
  let y = +fromIso.slice(0, 4);
  let m = +fromIso.slice(5, 7);
  for (let i = 0; i < 60; i++) {
    const first = `${y}-${String(m).padStart(2, "0")}-01`;
    if (first > toIso) break;
    for (const e of getExpiries(symbol, toISTDate(first, "09:00"), 8)) {
      if (e.type === "monthly" && e.date >= fromIso && e.date <= toIso) out.add(e.date);
    }
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return [...out].sort();
}

describe("monthlyExpiryDates", () => {
  const symbols = ["NIFTY", "BANKNIFTY", "SENSEX", "BANKEX", "FINNIFTY", "MIDCPNIFTY", ...STATIC_FNO_STOCKS.slice(0, 12)];
  const ranges: Array<[string, string]> = [
    ["2025-06-01", "2025-12-31"],
    ["2026-07-10", "2027-02-14"],
    ["2026-12-30", "2026-12-31"],
    ["2026-03-15", "2026-03-15"],
  ];
  it("matches the getExpiries-based walk for indices and stocks", () => {
    for (const s of symbols) for (const [a, b] of ranges) expect(monthlyExpiryDates(s, a, b)).toEqual(reference(s, a, b));
  });
  it("returns a fresh array each time (cache is not mutable from outside)", () => {
    const a = monthlyExpiryDates("RELIANCE", "2026-01-01", "2026-06-30");
    a.push("x");
    expect(monthlyExpiryDates("RELIANCE", "2026-01-01", "2026-06-30")).not.toContain("x");
  });
  it("returns [] for an inverted range", () => {
    expect(monthlyExpiryDates("NIFTY", "2026-02-01", "2026-01-01")).toEqual([]);
  });
});
