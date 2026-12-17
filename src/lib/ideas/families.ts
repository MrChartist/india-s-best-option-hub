/**
 * Strategy families the rules can suggest. Each resolves to a template in
 * src/lib/strategyTemplates.ts, so strikes follow the same delta / expected-move rules the Strategy
 * builder uses on the real chain.
 */
import type { FamilyDef, FamilyId } from "./types";

export const FAMILIES: Record<FamilyId, FamilyDef> = {
  iron_condor: { id: "iron_condor", label: "Iron condor", templateId: "iron-condor", bias: "neutral", premium: "credit", definedRisk: true, multiExpiry: false },
  short_strangle: { id: "short_strangle", label: "Short strangle", templateId: "short-strangle", bias: "neutral", premium: "credit", definedRisk: false, multiExpiry: false },
  iron_fly: { id: "iron_fly", label: "Iron butterfly", templateId: "iron-butterfly", bias: "neutral", premium: "credit", definedRisk: true, multiExpiry: false },
  long_straddle: { id: "long_straddle", label: "Long straddle", templateId: "long-straddle", bias: "volatile", premium: "debit", definedRisk: true, multiExpiry: false },
  long_strangle: { id: "long_strangle", label: "Long strangle", templateId: "long-strangle", bias: "volatile", premium: "debit", definedRisk: true, multiExpiry: false },
  call_calendar: { id: "call_calendar", label: "Call calendar", templateId: "call-calendar", bias: "neutral", premium: "debit", definedRisk: true, multiExpiry: true },
  bull_call_spread: { id: "bull_call_spread", label: "Bull call spread", templateId: "bull-call-spread", bias: "bullish", premium: "debit", definedRisk: true, multiExpiry: false },
  bull_put_spread: { id: "bull_put_spread", label: "Bull put spread", templateId: "bull-put-spread", bias: "bullish", premium: "credit", definedRisk: true, multiExpiry: false },
  bear_put_spread: { id: "bear_put_spread", label: "Bear put spread", templateId: "bear-put-spread", bias: "bearish", premium: "debit", definedRisk: true, multiExpiry: false },
  bear_call_spread: { id: "bear_call_spread", label: "Bear call spread", templateId: "bear-call-spread", bias: "bearish", premium: "credit", definedRisk: true, multiExpiry: false },
};

export const FAMILY_IDS = Object.keys(FAMILIES) as FamilyId[];

export function familyDef(id: FamilyId): FamilyDef {
  return FAMILIES[id];
}
