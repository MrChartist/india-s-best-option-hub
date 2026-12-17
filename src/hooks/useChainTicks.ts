/**
 * Live ticks for a set of option contracts, batched for React.
 *
 *   useInstrumentTicks(refs)  any contracts (paper positions)
 *   useChainTicks(chain, …)   the strikes around ATM of the displayed chain (≤ 200 instruments)
 *
 * Both subscribe through the refcounted marketWS client (Dhan full packets: LTP, depth, volume,
 * OI), diff the subscription when the set changes (symbol or expiry switch, ATM drift), release it
 * on unmount, and are replayed by the client after a reconnect. Opening a subscription connects
 * nothing: with no proxy (sample mode) no socket is opened and no tick arrives.
 *
 * Ticks are folded into one patch per instrument and committed at most once per animation frame
 * (and not more often than `minFlushMs`). `ticksLive` is true while ticks keep arriving and the
 * Dhan feed is up; after TICK_SILENCE_MS without one it turns false so callers poll again.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { marketWS, type FeedStatus, type InstrumentSet, type TickListener } from "@/lib/websocketClient";
import { tickKey, type InstrumentRef } from "@/lib/instrumentKeys";
import { accumulatePatch, selectChainInstruments, tickToPatch, CHAIN_TICK_CAP, CHAIN_TICK_WINDOW, type TickPatch, type TickPatchMap } from "@/lib/ticks/chainTicks";
import { createFrameBatcher, type FrameBatcherOptions } from "@/lib/ticks/frameBatcher";
import { TICK_SILENCE_MS, ticksFlowing } from "@/lib/ticks/policy";
import type { OptionData } from "@/lib/mockData";

/** The part of the market client these hooks use (injectable in tests). */
export interface TickClient {
  openInstrumentSet(callback: TickListener): InstrumentSet;
  onFeedStatus(callback: (s: FeedStatus) => void): () => void;
}

export interface InstrumentTicksOptions {
  /** False subscribes nothing (sample data, unknown symbol, no feed ids). Default true. */
  enabled?: boolean;
  /** Minimum gap between commits, ms. Default 0: every animation frame that has ticks. */
  minFlushMs?: number;
  /** Silence after which ticks no longer count as live. Default TICK_SILENCE_MS (10 s). */
  silenceMs?: number;
  client?: TickClient;
  /** Frame scheduler override (tests). */
  raf?: FrameBatcherOptions["raf"];
  cancelRaf?: FrameBatcherOptions["cancelRaf"];
}

export interface InstrumentTicks {
  /** Latest folded patch per "segment:securityId", for the instruments still subscribed. */
  patches: TickPatchMap;
  /** Ticks are arriving (within the silence window) and the Dhan feed is up. */
  ticksLive: boolean;
  /** Epoch ms of the newest tick, or null. */
  lastTickAt: number | null;
  /** Instruments subscribed. */
  subscribed: number;
}

const EMPTY: TickPatchMap = new Map();

interface TickState {
  patches: TickPatchMap;
  lastTickAt: number | null;
}

const EMPTY_STATE: TickState = { patches: EMPTY, lastTickAt: null };

export function useInstrumentTicks(refs: readonly InstrumentRef[], opts: InstrumentTicksOptions = {}): InstrumentTicks {
  const client: TickClient = opts.client ?? marketWS;
  const enabled = opts.enabled ?? true;
  const minFlushMs = opts.minFlushMs ?? 0;
  const silenceMs = opts.silenceMs ?? TICK_SILENCE_MS;
  const { raf, cancelRaf } = opts;

  const keys = useMemo(() => (enabled ? refs.map((r) => tickKey(r.exchangeSegment, r.securityId)) : []), [refs, enabled]);
  const signature = keys.join(",");
  const latestRefs = useRef(refs);
  latestRefs.current = enabled ? refs : [];
  const latestSig = useRef(signature);
  latestSig.current = signature;

  const [state, setState] = useState<TickState>(EMPTY_STATE);
  const [feedUp, setFeedUp] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const setRef = useRef<InstrumentSet | null>(null);
  /** The signature last sent to the set, so a mount does not update it twice. */
  const appliedSig = useRef<string | null>(null);

  // Feed status: a dropped proxy or Dhan feed ends "live" at once, without waiting for silence.
  useEffect(() => {
    if (!enabled) return;
    return client.onFeedStatus((s) => setFeedUp(!!s.proxyConnected && !!s.dhanConnected));
  }, [client, enabled]);

  // One subscription set per mount; ticks fold into `pending` and commit once per frame.
  useEffect(() => {
    if (!enabled) {
      setState(EMPTY_STATE);
      return;
    }
    const pending = new Map<string, TickPatch>();
    const batcher = createFrameBatcher(
      () => {
        if (pending.size === 0) return;
        const batch = [...pending.values()];
        pending.clear();
        setState((prev) => {
          const next = new Map(prev.patches);
          let newest = prev.lastTickAt ?? -Infinity;
          for (const p of batch) {
            next.set(p.key, accumulatePatch(next.get(p.key), p));
            if (p.at > newest) newest = p.at;
          }
          return { patches: next, lastTickAt: Number.isFinite(newest) ? newest : null };
        });
      },
      { minIntervalMs: minFlushMs, raf, cancelRaf },
    );
    const set = client.openInstrumentSet((t) => {
      const p = tickToPatch(t);
      if (!p) return;
      pending.set(p.key, accumulatePatch(pending.get(p.key), p));
      batcher.schedule();
    });
    setRef.current = set;
    set.update(latestRefs.current);
    appliedSig.current = latestSig.current;
    return () => {
      batcher.cancel();
      set.close();
      setRef.current = null;
      appliedSig.current = null;
      setState(EMPTY_STATE);
    };
  }, [client, enabled, minFlushMs, raf, cancelRaf]);

  // The wanted set changed (expiry or symbol switch, ATM drift): subscribe only the difference,
  // and forget patches for instruments that left.
  useEffect(() => {
    const set = setRef.current;
    if (!set || appliedSig.current === signature) return;
    set.update(latestRefs.current);
    appliedSig.current = signature;
    const wanted = new Set(signature ? signature.split(",") : []);
    setState((prev) => {
      let drop = false;
      for (const k of prev.patches.keys()) if (!wanted.has(k)) drop = true;
      if (!drop) return prev;
      const next = new Map<string, TickPatch>();
      for (const [k, v] of prev.patches) if (wanted.has(k)) next.set(k, v);
      return { patches: next, lastTickAt: next.size ? prev.lastTickAt : null };
    });
  }, [signature]);

  // Wake up when the silence window of the newest tick ends, so "live" can lapse without new ticks.
  const { lastTickAt } = state;
  useEffect(() => {
    if (lastTickAt === null) return;
    // No setNow here: that would add a render per flush. A `now` older than the tick still reads
    // as live, and the timer below brings it up to date when the window ends.
    const wait = lastTickAt + silenceMs - Date.now();
    if (wait <= 0) {
      setNow(Date.now());
      return;
    }
    const id = setTimeout(() => setNow(Date.now()), wait + 1);
    return () => clearTimeout(id);
  }, [lastTickAt, silenceMs]);

  const ticksLive = enabled && feedUp && keys.length > 0 && ticksFlowing(lastTickAt, Math.max(now, 0), silenceMs);
  return { patches: state.patches, ticksLive, lastTickAt, subscribed: keys.length };
}

export interface ChainTicksOptions extends InstrumentTicksOptions {
  symbol: string;
  /** The ATM strike of the displayed chain (the window is centred on it). */
  atmStrike: number;
  /** Strikes either side of ATM. Default 15. */
  window?: number;
  /** Most instruments. Default 200. */
  cap?: number;
}

/**
 * Subscribe the strikes around ATM of a chain (both legs, nearest first, at most `cap`) and return
 * their batched tick patches. Pass the chain of the displayed expiry: a new expiry or symbol
 * brings new security ids, so the old ones are unsubscribed and the new ones subscribed.
 */
export function useChainTicks(chain: readonly OptionData[], opts: ChainTicksOptions): InstrumentTicks {
  const { symbol, atmStrike, window = CHAIN_TICK_WINDOW, cap = CHAIN_TICK_CAP, enabled = true, ...rest } = opts;
  const selected = useMemo(
    () => (enabled ? selectChainInstruments(chain, { symbol, atmStrike, window, cap }).refs : []),
    [chain, symbol, atmStrike, window, cap, enabled],
  );
  return useInstrumentTicks(selected, { ...rest, enabled });
}
