import { describe, expect, it } from "vitest";
import type { StraddlePoint } from "@/components/expiry/expiryMath";
import { signTone } from "@/components/expiry/expiryMath";
import { summarisePremium } from "@/lib/straddles";
import { sellerPnlSinceOpen } from "./sellerPnl";

const pt = (ts: number, ce: number, pe: number): StraddlePoint =>
  ({ ts, strike: 25_000, peStrike: 25_000, ce, pe, straddle: ce + pe, spot: 25_000 }) as unknown as StraddlePoint;

describe("sellerPnlSinceOpen", () => {
  it("is a gain (positive, green) when the premium falls", () => {
    const summary = summarisePremium([pt(1, 100, 100), pt(2, 90, 80)]);
    const s = sellerPnlSinceOpen(summary);
    expect(summary.change).toBe(-30); // the header's price change: premium down 30
    expect(s.pnl).toBe(30); // the seller is up the same 30
    expect(s.pnlPct).toBeCloseTo(15);
    expect(s.open).toBe(200);
    expect(signTone(s.pnl)).toBe("text-bullish");
  });

  it("is a loss (negative, red) when the premium rises", () => {
    const s = sellerPnlSinceOpen(summarisePremium([pt(1, 100, 100), pt(2, 130, 110)]));
    expect(s.pnl).toBe(-40);
    expect(s.pnlPct).toBeCloseTo(-20);
    expect(signTone(s.pnl)).toBe("text-bearish");
  });

  it("returns NaN without history or with a zero opening premium", () => {
    expect(Number.isNaN(sellerPnlSinceOpen(summarisePremium([])).pnl)).toBe(true);
    const zero = sellerPnlSinceOpen(summarisePremium([pt(1, 0, 0), pt(2, 5, 5)]));
    expect(zero.pnl).toBe(-10);
    expect(Number.isNaN(zero.pnlPct)).toBe(true);
  });
});
