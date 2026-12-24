import { useState } from "react";
import { ChevronDown, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePhone } from "@/components/strategy/usePhone";
import { Skeleton } from "@/components/ui/skeleton";
import type { RankedCandidate } from "@/lib/optimizer";
import { ResultCard } from "./ResultCard";
import { ResultsTable } from "./ResultsTable";
import type { PayoffView, ResultActions } from "./resultHelpers";

const ROW_SKELETONS = ["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8"];
const CARD_SKELETONS = ["c1", "c2", "c3", "c4", "c5", "c6"];

const PHONE_FIRST = 3;

export type ResultsLayout = "cards" | "table";

export interface ResultsGridProps extends ResultActions {
  results: RankedCandidate[];
  view: PayoffView | null;
  loading: boolean;
  emptyHint?: string;
  /** Cards (default) or the compact table. */
  layout?: ResultsLayout;
  /** The reader's view is Neutral (explains the "matches your view" chip). */
  neutralView?: boolean;
}

/** Ranked strategies as cards or a compact table, with loading and empty states. */
export function ResultsGrid({ results, view, loading, onOpen, onAddToBasket, onPaperTrade, emptyHint, layout = "cards", neutralView = false }: ResultsGridProps) {
  const phone = usePhone();
  const [all, setAll] = useState(false);
  if (loading && results.length === 0 && layout === "table") {
    return (
      <div className="space-y-1.5 rounded-[20px] border border-border bg-card p-3" role="status" aria-busy="true" aria-label="Loading strategies">
        <Skeleton className="h-6 w-full" />
        {ROW_SKELETONS.map((k) => (
          <Skeleton key={k} className="h-11 w-full" />
        ))}
      </div>
    );
  }
  if (loading && results.length === 0) {
    return (
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 min-[1700px]:grid-cols-3" role="status" aria-busy="true" aria-label="Loading strategies">
        {CARD_SKELETONS.map((k) => (
          <Skeleton key={k} className="h-[600px] rounded-[20px]" />
        ))}
      </div>
    );
  }
  if (results.length === 0 || !view) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-[20px] border border-border bg-card px-4 py-6  text-center">
        <SearchX className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
        <p className="text-[17px] font-semibold">No strategy fits these settings</p>
        <p className="max-w-md text-body-sm text-muted-foreground">
          {emptyHint ?? "Try a larger budget, a target further from spot, more strikes around ATM, or looser liquidity filters."}
        </p>
      </div>
    );
  }
  const wrap = loading ? "pointer-events-none opacity-60 transition-opacity" : "transition-opacity";
  if (layout === "table") {
    return (
      <div className={wrap} aria-busy={loading}>
        <ResultsTable results={results} view={view} onOpen={onOpen} onAddToBasket={onAddToBasket} onPaperTrade={onPaperTrade} neutralView={neutralView} />
      </div>
    );
  }
  // Phones draw the best three first; the rest are one tap away.
  const shown = phone && !all ? results.slice(0, PHONE_FIRST) : results;
  return (
    <div className={wrap} aria-busy={loading}>
      <ol className="grid grid-cols-1 gap-3 md:grid-cols-2 min-[1700px]:grid-cols-3" aria-label="Ranked strategies">
        {shown.map((c, i) => (
          <li key={c.id} className="flex min-w-0">
            <div className="h-full w-full">
              <ResultCard candidate={c} view={view} primary={i === 0} neutralView={neutralView} onOpen={onOpen} onAddToBasket={onAddToBasket} onPaperTrade={onPaperTrade} />
            </div>
          </li>
        ))}
      </ol>
      {shown.length < results.length ? (
        <Button variant="outline" className="mt-3 h-11 w-full" onClick={() => setAll(true)}>
          Show all {results.length} strategies <ChevronDown aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}
