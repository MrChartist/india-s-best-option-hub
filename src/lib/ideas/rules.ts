/**
 * Rules engine: regime → candidate strategy families. Pure and deterministic.
 *
 * Each rule names the signals it needs. When one is missing the rule is skipped and the reason is
 * reported (never evaluated on a guess). Rules that fire propose families with a fit weight; small
 * modifiers then adjust the weights for an event before expiry, expiry day, the PCR tilt and how
 * far max pain sits from spot. The risk preference removes undefined-risk families last.
 */
import { formatDateIST, formatNumberIN, formatPct, formatStrike } from "@/lib/options";
import { FAMILIES } from "./families";
import type { EventLite, FamilyId, FamilyPick, Regime, RuleOutcome, RulesResult, SignalKey } from "./types";

export const SIGNAL_LABEL: Record<SignalKey, string> = {
  iv: "IV rank",
  trend: "Trend",
  pcr: "PCR",
  maxPain: "Max pain",
  expectedMove: "Expected move",
  dte: "Days to expiry",
  events: "Events calendar",
};

export interface IdeaRule {
  id: string;
  title: string;
  requires: SignalKey[];
  applies: (r: Regime) => boolean;
  families: (r: Regime) => Array<{ family: FamilyId; fit: number }>;
  why: (r: Regime) => string;
}

// ── Signal phrases (cited in every "why now") ──

const signed = (v: number, dp = 1) => formatPct(v, { decimals: dp, signed: true });

export function ivPhrase(r: Regime): string {
  const v = r.iv.value;
  if (!v) return "IV rank unavailable";
  const pct = v.percentile !== null ? `, percentile ${formatNumberIN(v.percentile, 0)}` : "";
  return `IV rank ${formatNumberIN(v.rank, 0)}${pct} (${v.level})`;
}

export function trendPhrase(r: Regime): string {
  const t = r.trend.value;
  if (!t) return "trend unavailable";
  const band = `±${formatNumberIN(t.noisePct, 1)}%`;
  if (t.dir === "range") return `range-bound (20-day ${signed(t.changePct)}, inside ${band})`;
  return `${t.dir === "up" ? "trending up" : "trending down"} (20-day ${signed(t.changePct)}, beyond ${band})`;
}

/** Events that can move price or IV (holidays only shorten the week). */
export function catalysts(r: Regime): EventLite[] {
  return (r.events.value ?? []).filter((e) => e.kind !== "holiday");
}

function eventPhrase(e: EventLite): string {
  return `${e.title} on ${formatDateIST(e.date)}`;
}

function ivWeight(r: Regime, ifHigh: number, ifNormal: number, ifLow: number, ifUnknown: number): number {
  const lvl = r.iv.value?.level;
  return lvl === "high" ? ifHigh : lvl === "normal" ? ifNormal : lvl === "low" ? ifLow : ifUnknown;
}

// ── Rules ──

export const RULES: readonly IdeaRule[] = [
  {
    id: "rich-iv-range",
    title: "High IV and a range: sell premium",
    requires: ["iv", "trend"],
    applies: (r) => r.iv.value?.level === "high" && r.trend.value?.dir === "range",
    families: () => [
      { family: "iron_condor", fit: 0.9 },
      { family: "short_strangle", fit: 0.8 },
      { family: "iron_fly", fit: 0.65 },
    ],
    why: (r) => `${ivPhrase(r)} and price ${trendPhrase(r)}: options are rich and the range favours selling them.`,
  },
  {
    id: "cheap-iv-event",
    title: "Low IV with an event ahead: buy options",
    requires: ["iv", "events"],
    applies: (r) => r.iv.value?.level === "low" && catalysts(r).length > 0,
    families: () => [
      { family: "long_straddle", fit: 0.85 },
      { family: "call_calendar", fit: 0.7 },
      { family: "long_strangle", fit: 0.6 },
    ],
    why: (r) => `${ivPhrase(r)} with ${eventPhrase(catalysts(r)[0])} before expiry: options look cheap for a possible move.`,
  },
  {
    id: "cheap-iv-quiet",
    title: "Low IV, a range and no event: calendar",
    requires: ["iv", "trend", "events"],
    applies: (r) => r.iv.value?.level === "low" && r.trend.value?.dir === "range" && catalysts(r).length === 0,
    families: () => [{ family: "call_calendar", fit: 0.7 }],
    why: (r) => `${ivPhrase(r)}, price ${trendPhrase(r)} and no event before expiry: a calendar earns the faster decay of the near month while owning cheap later IV.`,
  },
  {
    id: "normal-iv-range",
    title: "Normal IV and a range: defined-risk income",
    requires: ["iv", "trend"],
    applies: (r) => r.iv.value?.level === "normal" && r.trend.value?.dir === "range",
    families: () => [
      { family: "iron_condor", fit: 0.7 },
      { family: "iron_fly", fit: 0.5 },
      { family: "call_calendar", fit: 0.5 },
    ],
    why: (r) => `${ivPhrase(r)} and price ${trendPhrase(r)}: a defined-risk range trade fits without paying up for options.`,
  },
  {
    id: "uptrend",
    title: "Uptrend: bull spreads",
    requires: ["trend"],
    applies: (r) => r.trend.value?.dir === "up",
    families: (r) => [
      { family: "bull_call_spread", fit: ivWeight(r, 0.6, 0.85, 0.85, 0.7) },
      { family: "bull_put_spread", fit: ivWeight(r, 0.85, 0.75, 0.55, 0.7) },
    ],
    why: (r) =>
      r.iv.value
        ? `Price is ${trendPhrase(r)} with ${ivPhrase(r)}: a bull spread follows the trend with capped risk.`
        : `Price is ${trendPhrase(r)}; IV rank is unavailable, so debit and credit bull spreads are weighted equally.`,
  },
  {
    id: "downtrend",
    title: "Downtrend: bear spreads",
    requires: ["trend"],
    applies: (r) => r.trend.value?.dir === "down",
    families: (r) => [
      { family: "bear_put_spread", fit: ivWeight(r, 0.6, 0.85, 0.85, 0.7) },
      { family: "bear_call_spread", fit: ivWeight(r, 0.85, 0.75, 0.55, 0.7) },
    ],
    why: (r) =>
      r.iv.value
        ? `Price is ${trendPhrase(r)} with ${ivPhrase(r)}: a bear spread follows the trend with capped risk.`
        : `Price is ${trendPhrase(r)}; IV rank is unavailable, so debit and credit bear spreads are weighted equally.`,
  },
  {
    id: "range-defined",
    title: "A range: defined-risk condor",
    requires: ["trend"],
    applies: (r) => r.trend.value?.dir === "range" && r.iv.value?.level !== "low",
    families: () => [
      { family: "iron_condor", fit: 0.55 },
      { family: "iron_fly", fit: 0.4 },
    ],
    why: (r) => `Price is ${trendPhrase(r)}: wings keep the risk defined whatever IV does.`,
  },
];

// ── Modifiers ──

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

function applyModifiers(picks: FamilyPick[], r: Regime): FamilyPick[] {
  const ev = catalysts(r);
  const dte = r.dte.value;
  const pcr = r.pcr.value;
  const mp = r.maxPain.value;
  return picks.map((p) => {
    const fam = FAMILIES[p.family];
    let fit = p.fit;
    const notes = [...p.notes];
    if (ev.length > 0 && fam.premium === "credit") {
      fit -= fam.definedRisk ? 0.12 : 0.2;
      notes.push(`${eventPhrase(ev[0])} is before expiry: short premium carries gap risk.`);
    }
    if (dte !== null && dte <= 1) {
      if (fam.premium === "credit" && !fam.definedRisk) fit -= 0.2;
      else if (fam.premium === "debit") fit -= 0.1;
      notes.push(`Expiry is ${dte === 0 ? "today" : "tomorrow"}: gamma risk is high and time value is thin.`);
    }
    if (pcr) {
      const tilt = pcr.band === "put-heavy" ? "bullish" : pcr.band === "call-heavy" ? "bearish" : null;
      if (tilt && fam.bias === tilt) {
        fit += 0.05;
        notes.push(`PCR ${formatNumberIN(pcr.value, 2)} (${pcr.label.toLowerCase()}) leans the same way.`);
      } else if (pcr.band === "extreme-put" && fam.bias === "bullish") {
        fit -= 0.05;
        notes.push(`PCR ${formatNumberIN(pcr.value, 2)} is extreme: crowded put writing can unwind sharply.`);
      }
    }
    if (mp && mp.emMultiple !== null && fam.bias === "neutral") {
      if (mp.emMultiple <= 0.5) {
        fit += 0.03;
        notes.push(`Max pain ${formatStrike(mp.strike)} sits within half the expected move.`);
      } else if (mp.emMultiple > 1) {
        fit -= 0.03;
        notes.push(`Max pain ${formatStrike(mp.strike)} is more than one expected move away.`);
      }
    }
    return { ...p, fit: clamp01(fit), notes };
  });
}

function missingInputs(rule: IdeaRule, r: Regime): string | null {
  for (const key of rule.requires) {
    const sig = r[key];
    if (sig.value === null) return `${SIGNAL_LABEL[key]} unavailable: ${sig.reason ?? "no data"}`;
  }
  return null;
}

/**
 * Evaluate every rule against the regime. Families proposed by several rules keep the highest fit
 * (and that rule's reason). With definedRiskOnly, undefined-risk families are removed and listed.
 */
export function evaluateRules(r: Regime, opts: { definedRiskOnly?: boolean } = {}, rules: readonly IdeaRule[] = RULES): RulesResult {
  const fired: RuleOutcome[] = [];
  const skipped: RuleOutcome[] = [];
  const notMatched: RuleOutcome[] = [];
  const best = new Map<FamilyId, FamilyPick>();
  for (const rule of rules) {
    const miss = missingInputs(rule, r);
    if (miss) {
      skipped.push({ ruleId: rule.id, title: rule.title, reason: miss });
      continue;
    }
    if (!rule.applies(r)) {
      notMatched.push({ ruleId: rule.id, title: rule.title });
      continue;
    }
    const why = rule.why(r);
    fired.push({ ruleId: rule.id, title: rule.title, why });
    for (const f of rule.families(r)) {
      const prev = best.get(f.family);
      if (!prev || f.fit > prev.fit) best.set(f.family, { family: f.family, fit: f.fit, ruleId: rule.id, why, notes: [] });
    }
  }
  let picks = applyModifiers(Array.from(best.values()), r);
  const filtered: RulesResult["filtered"] = [];
  if (opts.definedRiskOnly) {
    picks = picks.filter((p) => {
      if (FAMILIES[p.family].definedRisk) return true;
      filtered.push({ family: p.family, reason: `${FAMILIES[p.family].label} has unlimited risk.` });
      return false;
    });
  }
  picks.sort((a, b) => b.fit - a.fit || (a.family < b.family ? -1 : 1));
  return { picks, fired, skipped, notMatched, filtered };
}
