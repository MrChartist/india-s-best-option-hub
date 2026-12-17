/**
 * Positioning cards built by the feature streams. All cross-stream imports live in this one file,
 * so the integrator can adjust them in one place. Each card has its own error boundary.
 * One column on phones, two from 640 px, four on very wide screens; every card fills its cell.
 */
import GammaLevelsCard from "@/components/gex/GammaLevelsCard";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { lazyWithRetry } from "@/lib/lazyWithRetry";
import { DeferUntilVisible } from "@/components/DeferUntilVisible";
import { cn } from "@/lib/utils";
import { IVRankPairCard } from "./IVRankPairCard";
import { WidgetBoundary } from "./WidgetBoundary";
import { useDensityClasses } from "./density";

// These two draw with recharts (~400 KB). They load when scrolled near, so the dashboard's first
// paint never waits for the chart library.
const FiiLongCard = lazyWithRetry(() => import("@/components/participants/FiiLongCard"));
const PremiumTideCard = lazyWithRetry(() => import("@/components/flow/PremiumTideCard"));
const cardSkeleton = <Skeleton className="h-full min-h-[180px] w-full rounded-card" />;

export function FeatureCards() {
  const d = useDensityClasses();
  return (
    <div className={cn("grid min-w-0 grid-cols-1 sm:grid-cols-2 min-[1600px]:grid-cols-4 [&>*]:min-w-0", d.gap)}>
      <WidgetBoundary name="Gamma levels">
        <GammaLevelsCard symbol="NIFTY" />
      </WidgetBoundary>
      <WidgetBoundary name="Premium tide">
        <DeferUntilVisible fallback={cardSkeleton} className="h-full">
          <Suspense fallback={cardSkeleton}>
            <PremiumTideCard symbol="NIFTY" className="h-full" />
          </Suspense>
        </DeferUntilVisible>
      </WidgetBoundary>
      <WidgetBoundary name="FII index futures long %">
        <DeferUntilVisible fallback={cardSkeleton} className="h-full">
          <Suspense fallback={cardSkeleton}>
            <FiiLongCard />
          </Suspense>
        </DeferUntilVisible>
      </WidgetBoundary>
      <WidgetBoundary name="IV rank">
        <IVRankPairCard />
      </WidgetBoundary>
    </div>
  );
}
