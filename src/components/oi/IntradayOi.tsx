/** The intraday part of OI analysis. Loaded when it comes near the screen: it reads the day's snapshots and draws three charts. */
import { useOiSession } from "./useOiSession";
import { CumulativeOIChange, RangeOIChange } from "./OIFlowCharts";
import { OITimeSeries } from "./OITimeSeries";

export default function IntradayOi({ symbol, expiry, spot, unit }: { symbol: string; expiry: string; spot: number; unit?: "contracts" | "qty" }) {
  const session = useOiSession(symbol, expiry, spot);
  return (
    <section aria-labelledby="intraday-oi" className="space-y-3 sm:space-y-4">
      <div className="px-1 pt-2">
        <h2 id="intraday-oi" className="font-display text-[20px] font-semibold leading-7 tracking-[-0.015em]">
          Intraday OI
        </h2>
        <p className="text-body-sm text-muted-foreground">
          {session.source === "recorded" ? "From snapshots recorded in this browser today." : "No recorded session yet: showing a labelled sample day. Keep this tab open in market hours to record your own."}
        </p>
      </div>
      <div className="grid items-start gap-3 sm:gap-4 xl:grid-cols-2">
        <CumulativeOIChange session={session} unit={unit} />
        <RangeOIChange session={session} unit={unit} />
      </div>
      <OITimeSeries session={session} unit={unit} />
    </section>
  );
}
