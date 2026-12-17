import { afterEach, describe, expect, it } from "vitest";
import {
  formatCompactIN,
  formatCrore,
  formatINR,
  formatNumberIN,
  formatPct,
  formatSigned,
  formatStrike,
  getNumberGrouping,
  MINUS,
  setNumberGrouping,
  type NumberGroupingMode,
} from "../format";

afterEach(() => setNumberGrouping("indian"));

describe("number grouping", () => {
  it("defaults to Indian lakh / crore grouping", () => {
    expect(getNumberGrouping()).toBe("indian");
    expect(formatNumberIN(123456.5, 1)).toBe("1,23,456.5");
    expect(formatINR(12345678)).toBe("₹1,23,45,678.00");
    expect(formatStrike(24500)).toBe("24,500");
  });

  it("uses international thousands grouping", () => {
    setNumberGrouping("international");
    expect(formatNumberIN(123456.5, 1)).toBe("123,456.5");
    expect(formatINR(12345678)).toBe("₹12,345,678.00");
    expect(formatSigned(-1234567.891)).toBe(`${MINUS}1,234,567.89`);
    expect(formatCrore(67297.69)).toBe("₹67,298 Cr");
  });

  it("drops separators in plain mode", () => {
    setNumberGrouping("plain");
    expect(formatNumberIN(123456.5, 1)).toBe("123456.5");
    expect(formatINR(-12345678)).toBe(`${MINUS}₹12345678.00`);
    expect(formatStrike(24500)).toBe("24500");
    expect(formatPct(1234.5, { signed: true })).toBe("+1234.50%");
  });

  it("keeps compact units and decimals in every mode", () => {
    for (const mode of ["indian", "international", "plain"] as NumberGroupingMode[]) {
      setNumberGrouping(mode);
      expect(formatCompactIN(456000)).toBe("4.56L");
      expect(formatNumberIN(0.5, 2)).toBe("0.50");
      expect(formatNumberIN(Number.NaN)).toBe("—");
    }
  });

  it("falls back to Indian for an unknown mode", () => {
    setNumberGrouping("weird" as NumberGroupingMode);
    expect(getNumberGrouping()).toBe("indian");
    expect(formatNumberIN(1234567)).toBe("12,34,567");
  });
});
