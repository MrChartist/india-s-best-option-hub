/**
 * Turn a chain from the proxy's caches (chain-multi rows: { strikePrice, ce, pe }) into the alert
 * context the background engine evaluates, and price contracts for paper fills. Pure.
 *
 * Differences from the browser (src/lib/flow/alertContext.ts), stated so nobody is surprised:
 *  - ATM IV is the chain's own quoted IV at the strike nearest spot (CE/PE average), not the
 *    browser's Black-76 solve on the parity forward. Levels agree to a few tenths of a point.
 *  - No IV percentile, gamma flip or Premium Tide: those need browser-side history.
 */
import { finite } from "./shared/alertCore.mjs";

const num = (x) => (finite(x) ? x : NaN);
const pos = (x) => finite(x) && x > 0;

/** Strike with the least total writer payout (same definition as src/lib/options/chain.ts maxPain). */
export function chainMaxPain(chain) {
  const rows = (chain ?? []).filter((r) => r && pos(r.strikePrice)).sort((a, b) => a.strikePrice - b.strikePrice);
  let best = NaN;
  let bestTotal = Infinity;
  for (const { strikePrice: S } of rows) {
    let total = 0;
    for (const r of rows) {
      const ceOi = pos(r.ce?.oi) ? r.ce.oi : 0;
      const peOi = pos(r.pe?.oi) ? r.pe.oi : 0;
      if (S > r.strikePrice) total += ceOi * (S - r.strikePrice);
      if (S < r.strikePrice) total += peOi * (r.strikePrice - S);
    }
    if (total < bestTotal) {
      bestTotal = total;
      best = S;
    }
  }
  return best;
}

/** Put/call OI ratio over the chain; NaN without call OI. */
export function chainPcr(chain) {
  let ce = 0;
  let pe = 0;
  for (const r of chain ?? []) {
    ce += pos(r?.ce?.oi) ? r.ce.oi : 0;
    pe += pos(r?.pe?.oi) ? r.pe.oi : 0;
  }
  return ce > 0 ? pe / ce : NaN;
}

/** The chain's quoted IV (percent) at the strike nearest spot; NaN when neither leg has one. */
export function chainAtmIv(chain, spot) {
  const rows = (chain ?? []).filter((r) => r && pos(r.strikePrice));
  if (!rows.length || !pos(spot)) return NaN;
  const row = rows.reduce((b, r) => (Math.abs(r.strikePrice - spot) < Math.abs(b.strikePrice - spot) ? r : b), rows[0]);
  const ivs = [row.ce?.iv, row.pe?.iv].filter(pos);
  return ivs.length ? ivs.reduce((a, v) => a + v, 0) / ivs.length : NaN;
}

/**
 * Alert context for one underlying from a real chain. Returns null for an unusable feed (no spot,
 * no rows). `ts` is the data time; the engine only re-evaluates chain rules on newer data.
 */
export function marketFromChain({ symbol, expiry, spot, chain, ts }) {
  const rows = (chain ?? []).filter((r) => r && pos(r.strikePrice));
  if (!pos(spot) || rows.length === 0 || !finite(ts)) return null;
  const m = {
    symbol,
    ts,
    spot,
    expiry,
    strikes: rows.map((r) => ({
      strike: r.strikePrice,
      ceOi: finite(r.ce?.oi) ? r.ce.oi : 0,
      peOi: finite(r.pe?.oi) ? r.pe.oi : 0,
      ceOiChg: finite(r.ce?.oiChange) ? r.ce.oiChange : 0,
      peOiChg: finite(r.pe?.oiChange) ? r.pe.oiChange : 0,
    })),
    quotes: rows.map((r) => ({
      strike: r.strikePrice,
      ce: { ltp: num(r.ce?.ltp), iv: num(r.ce?.iv), oiChange: num(r.ce?.oiChange) },
      pe: { ltp: num(r.pe?.ltp), iv: num(r.pe?.iv), oiChange: num(r.pe?.oiChange) },
    })),
    maxPain: chainMaxPain(rows),
  };
  const pcr = chainPcr(rows);
  if (finite(pcr)) m.pcr = pcr;
  const iv = chainAtmIv(rows, spot);
  if (finite(iv) && iv > 0) m.atmIv = iv;
  return m;
}

/**
 * Quote for one contract from a chain, optionally overridden by a fresh live tick
 * (`tickFor(securityId)` → { ltp, bid?, ask? } or null). Null when the contract has no price.
 */
export function contractQuote(chain, strike, type, source, tickFor = () => null) {
  const row = (chain ?? []).find((r) => r?.strikePrice === strike);
  const leg = row ? (type === "CE" ? row.ce : row.pe) : null;
  if (!leg) return null;
  const q = { bid: pos(leg.bidPrice) ? leg.bidPrice : 0, ask: pos(leg.askPrice) ? leg.askPrice : 0, ltp: pos(leg.ltp) ? leg.ltp : 0, source };
  const t = leg.securityId !== undefined ? tickFor(String(leg.securityId)) : null;
  if (t && pos(t.ltp)) {
    q.ltp = t.ltp;
    q.source = "dhan-live";
    if (pos(t.bid) && pos(t.ask) && t.ask >= t.bid) {
      q.bid = t.bid;
      q.ask = t.ask;
    }
  }
  return q.ltp > 0 || (q.bid > 0 && q.ask > 0) ? q : null;
}
