import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, ArrowRight, FlaskConical, Radio, Database, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { strategyBuilderUrl } from "@/components/option-chain/basket";
import { formatDateIST, formatINR, formatNumberIN, getLotSize } from "@/lib/options";
import type { ScreenerRow } from "@/lib/screener/metrics";
import type { PresetId } from "@/lib/screener/presets";
import { buildSuggestedLegs, netPremiumPerUnit, suggestionFor, type SuggestedStructure } from "@/lib/screener/suggest";
import { loadSuggestionChain, type SuggestionChainSource } from "@/lib/screener/suggestChain";
import { choiceInk } from "@/lib/choiceTone";
import { cn } from "@/lib/utils";

type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | {
      status: "ready";
      structure: SuggestedStructure;
      expiry: string;
      source: SuggestionChainSource;
      reason?: string;
      spot: number;
    };

const SOURCE_BADGE: Record<
  SuggestionChainSource,
  { label: string; variant: "bullish" | "neutral" | "warning"; Icon: typeof Radio }
> = {
  live: { label: "Live chain", variant: "bullish", Icon: Radio },
  cache: { label: "Last saved chain", variant: "neutral", Icon: Database },
  sample: { label: "Sample chain", variant: "warning", Icon: FlaskConical },
};

export interface SuggestionDialogProps {
  row: ScreenerRow | null;
  preset: PresetId | null;
  /** False when the screener itself is in sample mode: never price sample rows off a live chain. */
  allowLive: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Preview of the suggested structure for one row, with a hand-off to the Strategy Builder. */
export function SuggestionDialog({ row, preset, allowLive, onOpenChange }: SuggestionDialogProps) {
  const navigate = useNavigate();
  const [state, setState] = useState<State>({ status: "loading" });
  const meta = row ? suggestionFor(row, preset) : null;

  useEffect(() => {
    if (!row) return;
    const m = suggestionFor(row, preset);
    if (!m) {
      setState({
        status: "error",
        message: "Nothing in this row points to a clear structure yet. Wait for IV, HV or futures OI to be scanned.",
      });
      return;
    }
    const ctrl = new AbortController();
    setState({ status: "loading" });
    loadSuggestionChain(row, { allowLive, signal: ctrl.signal })
      .then((chain) => {
        if (ctrl.signal.aborted) return;
        if (!chain) {
          setState({ status: "error", message: "No option chain is available for this symbol." });
          return;
        }
        const structure = buildSuggestedLegs(m, chain.model, row.symbol, chain.expiry);
        setState({
          status: "ready",
          structure,
          expiry: chain.expiry,
          source: chain.source,
          reason: chain.reason,
          spot: chain.model.spot,
        });
      })
      .catch(() => {
        if (!ctrl.signal.aborted)
          setState({ status: "error", message: "The option chain could not be loaded. Please try again." });
      });
    return () => ctrl.abort();
  }, [row, preset, allowLive]);

  const open = row !== null;
  const ready = state.status === "ready" ? state : null;
  const legs = ready?.structure.legs ?? [];
  const lot = row && ready ? (getLotSize(row.symbol, ready.expiry) ?? NaN) : NaN;
  const hasLot = Number.isFinite(lot);
  const { net, unpriced } = netPremiumPerUnit(legs);
  const src = ready ? SOURCE_BADGE[ready.source] : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-6 font-display">
            <Sparkles className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            {row ? `${row.symbol}: ${meta?.title ?? "Suggested structure"}` : "Suggested structure"}
          </DialogTitle>
          <DialogDescription>
            {meta?.rationale ?? "A starting point to study in the Strategy Builder."}
          </DialogDescription>
        </DialogHeader>

        {state.status === "loading" ? (
          <div className="space-y-2" role="status" aria-busy="true" aria-label="Loading option chain">
            <Skeleton className="h-5 w-40" />
            {["l1", "l2", "l3", "l4"].map((k) => (
              <Skeleton key={k} className="h-8 w-full" />
            ))}
          </div>
        ) : state.status === "error" ? (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-tile border border-border px-3 py-2 text-[14px] text-warning"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {state.message}
          </p>
        ) : ready ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-body-sm text-muted-foreground">
              {src ? (
                <Badge
                  variant={src.variant}
                  title={
                    ready.source === "sample"
                      ? "Black-76 prices generated for illustration. Not market data."
                      : undefined
                  }
                >
                  <src.Icon aria-hidden="true" />
                  {src.label}
                </Badge>
              ) : null}
              <span>
                Expiry {formatDateIST(ready.expiry)} · spot {formatINR(ready.spot, { decimals: 2 })}
                
              </span>
            </div>
            {ready.source === "sample" && ready.reason ? (
              <p className="text-body-sm text-muted-foreground">{ready.reason} Premiums below are illustrative.</p>
            ) : null}

            {legs.length === 0 ? (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-tile border border-border px-3 py-2 text-[14px] text-warning"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                {ready.structure.error ?? "The legs could not be built from this chain."}
              </p>
            ) : (
              <>
                <div>
                  <p className="text-[14px] text-muted-foreground">{net >= 0 ? "You receive" : "You pay"}, {hasLot ? "per lot" : "per unit"}</p>
                  <p className={cn("font-num text-[34px] font-semibold leading-10 tracking-[-0.02em] tabular-nums", net >= 0 ? "text-bullish" : "text-bearish")}>
                    {hasLot ? formatINR(Math.abs(net) * lot, { decimals: 0 }) : formatINR(Math.abs(net), { decimals: 2 })}
                  </p>
                  <p className="text-[13px] text-muted-foreground">
                    {hasLot ? `${formatINR(Math.abs(net), { decimals: 2 })} per unit, lot of ${formatNumberIN(lot)}` : "Lot size not available for this symbol"}
                  </p>
                </div>
                <ul aria-label="Suggested legs, one lot each" className="divide-y divide-border rounded-[14px] border border-border">
                  {legs.map((l) => (
                    <li key={`${l.side}-${l.type}-${l.strike}`} className="flex items-center gap-3 px-3 py-2.5">
                      <span className={cn("w-12 shrink-0 rounded-pill py-0.5 text-center text-[13px] font-semibold", l.side === "BUY" ? "choice-buy" : "choice-sell")}>{l.side === "BUY" ? "Buy" : "Sell"}</span>
                      <span className="min-w-0 flex-1 text-[15px] font-semibold">
                        <span className="font-num tabular-nums">{formatNumberIN(l.strike, l.strike % 1 ? 2 : 0)}</span>{" "}
                        <span className={choiceInk(l.type)}>{l.type}</span>
                      </span>
                      <span className="text-right">
                        <span className="block font-num text-[15px] font-semibold tabular-nums">{l.premium > 0 ? formatINR(l.premium, { decimals: 2 }) : "—"}</span>
                        <span className="block text-[13px] text-muted-foreground">IV {l.iv !== null ? `${(l.iv * 100).toFixed(1)}%` : "—"}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}

            {unpriced > 0 ? (
              <p className="text-body-sm text-warning">
                {unpriced} leg{unpriced === 1 ? " has" : "s have"} no quote; check prices in the builder.
              </p>
            ) : null}
            <p className="text-body-sm text-muted-foreground">
              One lot per leg, before charges. See the margin and chance of profit in the Strategy Builder. Not investment
              advice.
            </p>
          </div>
        ) : null}

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button
            disabled={legs.length === 0}
            onClick={() => {
              onOpenChange(false);
              navigate(strategyBuilderUrl(legs));
            }}
          >
            Open in Strategy Builder
            <ArrowRight aria-hidden="true" />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
