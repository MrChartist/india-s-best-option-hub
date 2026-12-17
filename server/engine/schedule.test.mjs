import { afterEach, describe, expect, it } from "vitest";
import { engineWindow } from "./schedule.mjs";
import { setSpecialSessions } from "../lib/marketHours.mjs";

const at = (iso) => new Date(iso);
afterEach(() => setSpecialSessions({}));

describe("market-hours gate", () => {
  it("runs only in the regular session, IST", () => {
    expect(engineWindow(at("2026-12-17T03:44:00Z")).open).toBe(false); // 09:14 IST
    expect(engineWindow(at("2026-12-17T03:40:00Z")).reason).toMatch(/Pre-open/); // 09:10 IST
    expect(engineWindow(at("2026-12-17T03:45:00Z")).open).toBe(true); // 09:15 IST
    expect(engineWindow(at("2026-12-17T09:59:00Z")).open).toBe(true); // 15:29 IST
    expect(engineWindow(at("2026-12-17T10:00:00Z")).open).toBe(false); // 15:30 IST
  });

  it("skips weekends and exchange holidays", () => {
    expect(engineWindow(at("2026-12-19T05:00:00Z")).open).toBe(false); // Saturday
    const hol = engineWindow(at("2026-12-25T05:00:00Z"), ["2026-12-25"]);
    expect(hol).toEqual({ open: false, reason: "Exchange holiday", istDate: "2026-12-25" });
    // Unknown calendar: hours only.
    expect(engineWindow(at("2026-12-25T05:00:00Z"), null).open).toBe(true);
  });

  it("uses the IST date near midnight UTC", () => {
    expect(engineWindow(at("2026-12-17T20:00:00Z")).istDate).toBe("2026-12-18");
  });

  it("opens for an operator-declared special session", () => {
    setSpecialSessions({ "2026-11-08": { startMinute: 1110, endMinute: 1170, label: "Muhurat" } });
    expect(engineWindow(at("2026-11-08T13:10:00Z"), ["2026-11-08"])).toMatchObject({ open: true, reason: "Muhurat" }); // 18:40 IST, Sunday
  });
});
