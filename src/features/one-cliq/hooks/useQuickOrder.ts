/**
 * The execution path: one function that a keypress, a button, or a future live
 * adapter all travel through.
 *
 * Paper and live differ ONLY at the last hop. Everything before it — intent
 * construction, the rate limiter, the arming gate, the message log — is shared,
 * so paper genuinely exercises the code that will later move real money instead
 * of being a separate happy path that drifts out of sync.
 *
 * Phase 1 ships the paper adapter only. The live branch is deliberately left as
 * an explicit, visible refusal rather than a silent fallthrough.
 *
 * Paper fills are booked into the Paper Trading account (the one paper ledger,
 * origin "1cliq"), not into Position Tracker's manual store, so 1Cliq, Paper
 * Trading and Positions → Paper all show the same positions and P&L.
 */

import { useCallback, useRef, useState } from "react";
import { getLotSize } from "@/lib/positionStore";
import { createRateLimiter, rateLimitMessage, isDenied } from "../lib/rateLimiter";
import { simulateFill } from "../lib/fillModel";
import { recordOneCliqFill } from "../lib/paperLedger";
import { draftHasExits, resolveExits } from "@/components/order-ticket/exitDraft";
import type {
  ExecMode, FillResult, LegQuote, OptionType, OrderIntent, Side, TerminalConfig, TerminalMessage,
} from "../types";

const MAX_MESSAGES = 50;

let intentCounter = 0;
function newIntentId(): string {
  intentCounter += 1;
  return `i${Date.now().toString(36)}-${intentCounter}`;
}

export interface QuickOrderDeps {
  config: TerminalConfig;
  mode: ExecMode;
  /** Resolved securityId for a leg, when the chain has provided one. */
  securityIdFor: (optionType: OptionType) => string | undefined;
  quoteFor: (optionType: OptionType) => LegQuote;
  /** Underlying spot, for the paper account's short-option margin estimate. */
  spot?: number | null;
  onKeepAlive?: () => void;
}

export function useQuickOrder({ config, mode, securityIdFor, quoteFor, spot, onKeepAlive }: QuickOrderDeps) {
  const [messages, setMessages] = useState<TerminalMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const limiterRef = useRef(createRateLimiter());
  /** Guards against a double-click resolving twice while a fill is in flight. */
  const inFlightRef = useRef(false);

  const pushMessage = useCallback((tone: TerminalMessage["tone"], text: string) => {
    setMessages((prev) => [
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, at: Date.now(), tone, text },
      ...prev,
    ].slice(0, MAX_MESSAGES));
  }, []);

  const buildIntent = useCallback((optionType: OptionType, side: Side): OrderIntent | { error: string } => {
    const strike = optionType === "CE" ? config.callStrike : config.putStrike;
    if (!strike) return { error: `No ${optionType} strike selected.` };

    const quote = quoteFor(optionType);
    if (quote.ltp === null || quote.ltp <= 0) {
      // Never invent a price. Without a live quote there is no honest fill.
      return { error: `No live price for ${config.symbol} ${strike} ${optionType} yet.` };
    }

    return {
      intentId: newIntentId(),
      symbol: config.symbol,
      optionType,
      strike,
      side,
      lots: config.lots,
      securityId: securityIdFor(optionType),
      exchangeSegment: "NSE_FNO",
      variant: config.orderVariant,
      refPrice: quote.ltp,
      bid: quote.bid ?? null,
      ask: quote.ask ?? null,
      expiry: config.expiry,
    };
  }, [config, quoteFor, securityIdFor]);

  const execute = useCallback(async (optionType: OptionType, side: Side): Promise<FillResult | null> => {
    if (inFlightRef.current) return null;

    const verdict = limiterRef.current.tryConsume();
    if (isDenied(verdict)) {
      pushMessage("error", rateLimitMessage(verdict));
      return null;
    }

    const intent = buildIntent(optionType, side);
    if ("error" in intent) {
      pushMessage("error", intent.error);
      return null;
    }

    inFlightRef.current = true;
    setBusy(true);
    onKeepAlive?.();

    try {
      if (mode === "LIVE") {
        // Phase 1 is paper-only by design. Saying so plainly beats quietly
        // routing a live keypress into a paper fill, which would be a lie about
        // whether real money moved.
        pushMessage(
          "warning",
          "Live one-click execution is not enabled in this build — the order was NOT sent. Use the option chain's confirmed order flow for live trades.",
        );
        return null;
      }

      // PAPER only from here on. The Protect section's exits must make sense before anything fills.
      const draft = config.paperExits;
      if (draft && draftHasExits(draft)) {
        const pre = resolveExits(draft, { side: intent.side, entry: intent.refPrice, lotSize: getLotSize(intent.symbol, intent.expiry || undefined) ?? 0 });
        if (pre.errors.length) {
          pushMessage("error", `Paper order not placed. Protect: ${pre.errors[0]}`);
          return null;
        }
      }

      const fill = simulateFill(intent, {
        bid: intent.bid,
        ask: intent.ask,
      });

      if (fill.status === "REJECTED") {
        pushMessage("error", `Rejected: ${fill.reason || "no reason given"}`);
        return fill;
      }

      // Simulated latency happens AFTER the price is decided, so the fill price
      // reflects the moment of the keypress, as a real exchange fill would.
      await new Promise((r) => setTimeout(r, fill.latencyMs));

      // Exits are measured from the actual fill price, as the paper engine will run them.
      const lotSize = getLotSize(intent.symbol, intent.expiry || undefined);
      const exits = draft && draftHasExits(draft) ? resolveExits(draft, { side: intent.side, entry: fill.price, lotSize: lotSize ?? 0 }).exits : undefined;
      const booked = recordOneCliqFill({
        symbol: intent.symbol,
        expiry: intent.expiry,
        strike: intent.strike,
        optionType: intent.optionType,
        side: intent.side,
        lots: fill.lots,
        lotSize,
        price: fill.price,
        spot,
        exits,
      });
      if (!booked.ok) {
        pushMessage("error", `Paper account rejected: ${booked.reason}`);
        return { ...fill, status: "REJECTED", reason: booked.reason };
      }

      const slipNote = fill.slippage !== 0
        ? ` (${fill.slippage > 0 ? "+" : ""}${fill.slippage.toFixed(2)} vs LTP)`
        : "";
      const partialNote = fill.status === "PARTIAL" ? ` — PARTIAL, ${fill.reason}` : "";
      const exitNote = exits && Object.keys(exits).length ? ` · exits: ${[exits.sl ? `SL ${exits.sl.toFixed(2)}` : "", exits.target ? `TGT ${exits.target.toFixed(2)}` : "", exits.trail ? `trail ${exits.trail.amount}${exits.trail.unit === "pct" ? "%" : " pts"}` : "", exits.beAfter ? `cost after +${exits.beAfter}` : "", exits.timeExit ? "time exit" : ""].filter(Boolean).join(", ")}` : "";
      pushMessage(
        fill.status === "PARTIAL" ? "warning" : "success",
        `PAPER ${intent.side} ${fill.lots}× ${intent.symbol} ${intent.strike} ${intent.optionType} @ ₹${fill.price.toFixed(2)}${slipNote}${partialNote}${exitNote}`,
      );
      return fill;
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  }, [buildIntent, mode, onKeepAlive, pushMessage, spot, config.paperExits]);

  const clearMessages = useCallback(() => setMessages([]), []);

  return { execute, messages, latestMessage: messages[0] ?? null, busy, pushMessage, clearMessages };
}
