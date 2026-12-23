/**
 * The toolbar ticker in sample mode. Mounted only while the "Sample data" strip is docked under the
 * toolbar, so these numbers always sit directly above the words that say what they are.
 */
import { MarketTicker, type TickerQuote } from "@/components/MarketTicker";
import { useDashAllIndices, useDashIndices } from "@/components/dashboard/useDashboardData";
import { indexQuotes, vixQuote } from "@/lib/ticker";

export default function SampleTicker({ className }: { className?: string }) {
  const idx = useDashIndices();
  const all = useDashAllIndices();
  const quotes: TickerQuote[] = [...indexQuotes(idx.data.data), ...vixQuote(all.data.vix)];
  return <MarketTicker quotes={quotes} className={className} />;
}
