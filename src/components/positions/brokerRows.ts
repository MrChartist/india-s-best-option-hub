import type { BrokerTrackedPosition } from "@/lib/brokerPortfolio";
import { DASH, formatINR } from "@/lib/options";
import type { TrackedPosition } from "@/lib/positionStore";

/** A read-only row read from the broker (id `broker:dhan:…`). It is never written to positionStore. */
export function isBrokerRow(p: TrackedPosition): p is BrokerTrackedPosition {
  return (p as Partial<BrokerTrackedPosition>).readOnly === true && (p as Partial<BrokerTrackedPosition>).broker === "dhan";
}

/** A broker money figure, or "—" when Dhan did not report it (never a made-up zero). */
export const brokerMoney = (v: number | null | undefined): string => (v === null || v === undefined || !Number.isFinite(v) ? DASH : formatINR(v, { decimals: 0 }));
