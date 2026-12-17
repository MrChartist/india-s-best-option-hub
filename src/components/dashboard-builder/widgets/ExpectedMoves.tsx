/** "Expected move" section: one card per main index, each in its own error boundary. */
import { ExpectedMoveWidget } from "@/components/ExpectedMoveWidget";
import { WidgetBoundary } from "@/components/dashboard/WidgetBoundary";
import { useDensityClasses } from "@/components/dashboard/density";
import { cn } from "@/lib/utils";

export default function ExpectedMoves() {
  const d = useDensityClasses();
  return (
    <div className={cn("grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 [&>*]:min-w-0", d.gap)}>
      {["NIFTY", "BANKNIFTY", "SENSEX"].map((s) => (
        <WidgetBoundary key={s} name={`${s} expected move`}>
          <ExpectedMoveWidget symbol={s} />
        </WidgetBoundary>
      ))}
    </div>
  );
}
