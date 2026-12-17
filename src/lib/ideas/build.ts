/**
 * Concrete ideas: a family pick → real legs on the chain → the Strategy builder's own analysis.
 *
 * Legs come from the strategy templates (delta / expected-move strike rules) resolved on the chain
 * at mid prices. A leg without a real two-sided or traded quote fails the idea instead of being
 * priced off the model, so every premium on a card is a market price. Metrics (max profit and loss,
 * breakevens, POP, funds required, theta) come from analyseStrategy, the same code the builder uses.
 */
import type { OptionData } from "@/lib/mockData";
import {
  atmIV,
  chainForward,
  formatNumberIN,
  formatStrike,
  getDividendYield,
  getMarketParams,
  marginFundsRequired,
  strategyPayoffAtExpiry,
  strategyValueAt,
  timeToExpiryYears,
  type Leg,
  type OptionType,
} from "@/lib/options";
import { chainQuote, getTemplate, resolveTemplate, smileFromChain, type ResolveContext } from "@/lib/strategyTemplates";
import { analyseStrategy } from "@/components/strategy/strategyAnalysis";
import { toBuilderLegs } from "@/components/strategy/strategyState";
import { FAMILIES } from "./families";
import type { FamilyDef, FamilyId, FamilyPick, Idea, Regime } from "./types";

export interface IdeaChain {
  expiry: string;
  chain: OptionData[];
}

export interface IdeaMarket {
  symbol: string;
  spot: number;
  now: Date;
  /** Risk-free rate (decimal); defaults to the app's market parameters. */
  r?: number;
  front: IdeaChain;
  /** Next expiry, for calendars. */
  back: IdeaChain | null;
  lotSize: number;
  strikeStep: number;
}

export type BuildOutcome = { ok: true; idea: Idea } | { ok: false; family: FamilyId; reason: string };

const SPARK_POINTS = 41;

/** Payoff across ±2.5 expected moves (and every strike), at expiry or, for calendars, at the near expiry. */
export function payoffSpark(
  legs: Leg[],
  o: { spot: number; move: number; multiExpiry: boolean; now: Date; frontAt: Date | null; r: number; q: number; points?: number },
): Array<{ spot: number; pnl: number }> {
  if (legs.length === 0 || !(o.spot > 0)) return [];
  const move = o.move > 0 ? o.move : o.spot * 0.03;
  const strikes = legs.map((l) => l.strike).filter((k) => k > 0);
  const lo = Math.max(o.spot * 0.5, Math.min(o.spot - 2.5 * move, ...strikes.map((k) => k - move * 0.5)));
  const hi = Math.max(o.spot + 2.5 * move, ...strikes.map((k) => k + move * 0.5));
  const n = Math.max(8, o.points ?? SPARK_POINTS);
  const out: Array<{ spot: number; pnl: number }> = [];
  for (let i = 0; i < n; i++) {
    const S = lo + ((hi - lo) * i) / (n - 1);
    const pnl = o.multiExpiry && o.frontAt ? strategyValueAt(legs, S, { now: o.now, atDate: o.frontAt, r: o.r, q: o.q }) : strategyPayoffAtExpiry(legs, S);
    if (Number.isFinite(pnl)) out.push({ spot: S, pnl });
  }
  return out;
}

const fmtK = (k: number) => formatStrike(Math.round(k));

/** "What would make this wrong": the price levels (breakevens, 20-day range, 1σ band) that break the idea. */
export function wrongIf(fam: FamilyDef, breakevens: number[], r: Regime): string {
  const sym = r.symbol;
  const bes = [...breakevens].filter(Number.isFinite).sort((a, b) => a - b);
  const t = r.trend.value;
  const em = r.expectedMove.value;
  switch (fam.bias) {
    case "bullish": {
      const be = bes[0];
      const parts = [be ? `${sym} is below ${fmtK(be)} (breakeven) at expiry` : `${sym} falls instead of rising`];
      if (t) parts.push(`it closes below the 20-day low of ${fmtK(t.low)}`);
      return `Wrong if ${parts.join(", or ")}.`;
    }
    case "bearish": {
      const be = bes[bes.length - 1];
      const parts = [be ? `${sym} is above ${fmtK(be)} (breakeven) at expiry` : `${sym} rises instead of falling`];
      if (t) parts.push(`it closes above the 20-day high of ${fmtK(t.high)}`);
      return `Wrong if ${parts.join(", or ")}.`;
    }
    case "volatile": {
      const range = bes.length >= 2 ? `${fmtK(bes[0])}–${fmtK(bes[bes.length - 1])}` : "the breakevens";
      return `Wrong if ${sym} stays inside ${range} into expiry, or IV falls after the event (IV crush).`;
    }
    case "neutral":
    default: {
      if (fam.multiExpiry) {
        const band = em ? `${fmtK(em.lower)}–${fmtK(em.upper)}` : "the 1σ band";
        return `Wrong if ${sym} moves outside ${band} (1σ) before the near expiry, or later-month IV falls.`;
      }
      const range = bes.length >= 2 ? `${fmtK(bes[0])}–${fmtK(bes[bes.length - 1])}` : "the breakevens";
      const tail = t ? `, or breaks the 20-day range of ${fmtK(t.low)}–${fmtK(t.high)}` : "";
      return `Wrong if ${sym} closes outside ${range} (breakevens)${tail}, or IV jumps.`;
    }
  }
}

function strikeLabel(legs: Leg[]): string {
  const ks = Array.from(new Set(legs.map((l) => l.strike))).sort((a, b) => a - b);
  return ks.map((k) => formatNumberIN(k, Number.isInteger(k) ? 0 : 1)).join("/");
}

/** Build one concrete idea for a family pick, or say why it could not be built. */
export function buildIdea(pick: FamilyPick, m: IdeaMarket, regime: Regime): BuildOutcome {
  const fam = FAMILIES[pick.family];
  const fail = (reason: string): BuildOutcome => ({ ok: false, family: pick.family, reason });
  const template = getTemplate(fam.templateId);
  if (!template) return fail(`No template for ${fam.label}.`);
  if (!(m.spot > 0) || m.front.chain.length === 0) return fail("No option chain for this expiry.");
  if (fam.multiExpiry && !(m.back && m.back.chain.length > 0 && m.back.expiry > m.front.expiry)) {
    return fail(`${fam.label} needs the next expiry's chain, which is not available.`);
  }
  const T = timeToExpiryYears(m.front.expiry, m.now);
  if (!(T > 0)) return fail("This expiry has already settled.");
  const r = Number.isFinite(m.r) ? (m.r as number) : getMarketParams().r;
  const q = getDividendYield(m.symbol);
  const F = chainForward(m.front.chain, m.spot, T, r, q);
  const ivPct = atmIV(m.front.chain, F > 0 ? F : m.spot);
  if (!(ivPct > 0)) return fail("The chain has no usable ATM IV.");
  const atmIv = ivPct / 100;

  const chainFor = (e: string) => (e === m.front.expiry ? m.front.chain : m.back && e === m.back.expiry ? m.back.chain : undefined);
  const ctx: ResolveContext = {
    symbol: m.symbol,
    spot: m.spot,
    expiries: fam.multiExpiry && m.back ? [m.front.expiry, m.back.expiry] : [m.front.expiry],
    strikeStep: m.strikeStep,
    lotSizeFor: () => m.lotSize,
    chainFor,
    atmIv,
    priceMode: "mid",
    lots: 1,
    now: m.now,
    r,
    q,
  };
  const legs = resolveTemplate(template, ctx);
  if (legs.length === 0) return fail(`Could not place ${fam.label} strikes on this chain.`);
  for (const l of legs) {
    if (l.type === "FUT") return fail("Futures legs are not used for ideas.");
    if (!chainQuote(chainFor(l.expiry), l.strike, l.type as OptionType, l.side, "mid")) {
      return fail(`No market quote for the ${formatStrike(l.strike)} ${l.type}.`);
    }
  }
  if (new Set(legs.map((l) => `${l.expiry}|${l.strike}|${l.type}`)).size !== legs.length) {
    return fail(`The chain is too narrow for ${fam.label} wings.`);
  }

  const a = analyseStrategy({
    legs: toBuilderLegs(legs),
    spot: m.spot,
    now: m.now,
    r,
    q,
    atmIv,
    smile: smileFromChain(m.front.chain, F > 0 ? F : m.spot, atmIv),
    roundTrip: true,
  });
  if (a.empty) return fail(`Could not price ${fam.label}.`);
  const margin = marginFundsRequired(a.margin);
  const move = regime.expectedMove.value?.move ?? m.spot * atmIv * Math.sqrt(T);
  const id = `${fam.id}:${legs.map((l) => `${l.side[0]}${l.strike}${l.type}${l.expiry}`).join(",")}`;
  const idea: Idea = {
    id,
    family: fam.id,
    name: fam.label,
    label: `${fam.label} ${strikeLabel(legs)}`,
    why: pick.why,
    notes: pick.notes,
    wrong: wrongIf(fam, a.breakevens, regime),
    legs,
    expiry: m.front.expiry,
    maxProfit: a.maxProfit,
    maxLoss: a.maxLoss,
    unlimitedProfit: a.unlimitedProfit,
    unlimitedLoss: a.unlimitedLoss,
    maxIsEstimate: a.multiExpiry,
    breakevens: a.breakevens,
    pop: Number.isFinite(a.pop) ? a.pop : 0,
    margin,
    thetaPerDay: a.netGreeks.theta,
    rewardRisk: a.riskReward,
    returnOnMargin: a.returnOnMargin,
    netPremium: a.net.net,
    definedRisk: !a.unlimitedLoss,
    fit: pick.fit,
    payoff: payoffSpark(a.active, { spot: m.spot, move, multiExpiry: a.multiExpiry, now: m.now, frontAt: a.frontAt, r, q }),
  };
  return { ok: true, idea };
}

/** Build every pick; failures are kept with their reason so the page can say what was left out. */
export function buildIdeas(picks: FamilyPick[], m: IdeaMarket, regime: Regime): { ideas: Idea[]; failed: Array<{ family: FamilyId; reason: string }> } {
  const ideas: Idea[] = [];
  const failed: Array<{ family: FamilyId; reason: string }> = [];
  for (const p of picks) {
    const out = buildIdea(p, m, regime);
    if (out.ok) ideas.push(out.idea);
    else failed.push({ family: out.family, reason: out.reason });
  }
  return { ideas, failed };
}
