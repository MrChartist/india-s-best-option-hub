/** The body of each Expiry day tab, loaded with the chart library when the tabs come near the screen. */
import type { MarketSession } from "@/lib/options";
import { ExpiryOIWalls } from "./ExpiryOIWalls";
import { ExpiryRulesCard } from "./ExpiryRulesCard";
import type { ExpiryTab } from "./expiryTabs";
import { HeroZeroTable } from "./HeroZeroTable";
import { MultiStraddleChart } from "./MultiStraddleChart";
import { StraddleDecayVsTheory } from "./StraddleDecayVsTheory";
import type { ExpirySession } from "./useExpirySession";
import { WeeklyCompare } from "./WeeklyCompare";

export default function ExpiryTabPanel({ tab, symbol, s, nextExpiry, priceAt, session }: { tab: ExpiryTab; symbol: string; s: ExpirySession; nextExpiry: string; priceAt: Date; session: MarketSession }) {
  switch (tab) {
    case "decay":
      return <StraddleDecayVsTheory snaps={s.snaps} expiry={s.expiry} r={s.r} q={s.q} mode={s.mode} loading={s.isLoading} />;
    case "multi":
      return <MultiStraddleChart symbol={symbol} nearExpiry={s.expiry} nextExpiry={nextExpiry} nearSnaps={s.snaps} nearMode={s.mode} step={s.strikeStep} lotSize={s.lotSize} />;
    case "hero":
      return <HeroZeroTable symbol={symbol} chain={s.chain} spot={s.spot} expiry={s.expiry} r={s.r} q={s.q} lotSize={s.lotSize} snaps={s.snaps} mode={s.mode} at={priceAt} loading={s.isLoading} />;
    case "oi":
      return <ExpiryOIWalls chain={s.chain} spot={s.spot} snaps={s.snaps} mode={s.mode} lotSize={s.lotSize} expiry={s.expiry} loading={s.isLoading} />;
    case "compare":
      return <WeeklyCompare session={session} />;
    case "rules":
      return <ExpiryRulesCard symbol={symbol} spot={s.spot} lotSize={s.lotSize} step={s.strikeStep} expiry={s.expiry} sample={s.mode === "sample" || s.chainSource === "sample"} />;
  }
}
