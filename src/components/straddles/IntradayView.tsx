/** The intraday charts of the Straddles page, below the headline and its main chart. */
import type { StraddlePoint } from "@/components/expiry/expiryMath";
import type { SessionMode } from "@/components/expiry/useExpirySession";
import type { ChainSnapshot } from "@/lib/snapshotStore";
import { LegsChart } from "./LegsChart";
import { MultiStrikeChart } from "./MultiStrikeChart";
import { PremiumVsSpotChart } from "./PremiumVsSpotChart";

export default function IntradayView({ points, snaps, mult, unit, mode, domain, highlight }: { points: StraddlePoint[]; snaps: ChainSnapshot[]; mult: number; unit: string; mode: SessionMode; domain: [number, number]; highlight?: number }) {
  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="grid items-start gap-3 sm:gap-4 xl:grid-cols-2">
        <LegsChart points={points} mult={mult} unit={unit} mode={mode} domain={domain} />
        <PremiumVsSpotChart points={points} mult={mult} unit={unit} mode={mode} />
      </div>
      <MultiStrikeChart snaps={snaps} mult={mult} unit={unit} mode={mode} domain={domain} highlight={highlight} />
    </div>
  );
}
