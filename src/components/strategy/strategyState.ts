/**
 * Pure state helpers for the Strategy Builder: leg identity and immutable edits, the ?legs= basket
 * contract shared with the option chain / optimizer / calculators, ?s= share links, saved strategies
 * in localStorage, the target-date timeline and CSV export. No React here, so it is unit-tested.
 */
import { fnoStocks } from "@/lib/mockData";
import {
  addTradingDays,
  calendarDaysBetween,
  getContractSpec,
  isFiniteNumber,
  isTradingDay,
  istDateString,
  normalizeExpiry,
  nowIST,
  toISTDate,
} from "@/lib/options";

// Legs, base64url, the ?legs= basket contract and ?s= share links live in @/lib/strategy/state (pure, shared
// with lib code); re-exported here so existing imports keep working.
export * from "@/lib/strategy/state";
import { decodeShare, encodeShare, isRecord, makeLegId, parseLegsParam, type BuilderLeg, type ShareSource, type ShareState } from "@/lib/strategy/state";

// ───────────────────────────── Saved strategies ─────────────────────────────

export const SAVED_KEY = "mc_strategies_v1";

export interface SavedStrategy {
  id: string;
  name: string;
  symbol: string;
  savedAt: number;
  share: string;
}

export function isSavedStrategy(x: unknown): x is SavedStrategy {
  return (
    isRecord(x) &&
    typeof x.id === "string" &&
    typeof x.name === "string" &&
    typeof x.symbol === "string" &&
    isFiniteNumber(x.savedAt) &&
    typeof x.share === "string"
  );
}

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadSavedStrategies(): SavedStrategy[] {
  try {
    const raw = storage()?.getItem(SAVED_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isSavedStrategy).sort((a, b) => b.savedAt - a.savedAt) : [];
  } catch {
    return [];
  }
}

function writeSaved(list: SavedStrategy[]): boolean {
  try {
    const s = storage();
    if (!s) return false;
    s.setItem(SAVED_KEY, JSON.stringify(list.slice(0, 100)));
    return true;
  } catch {
    return false;
  }
}

/** Save (or overwrite by name + symbol). Returns the new list, or null when storage failed. */
export function saveStrategy(name: string, state: ShareState): SavedStrategy[] | null {
  const clean = name.trim().slice(0, 80) || "Untitled strategy";
  const list = loadSavedStrategies().filter((s) => !(s.name === clean && s.symbol === state.symbol));
  const entry: SavedStrategy = { id: makeLegId(), name: clean, symbol: state.symbol, savedAt: Date.now(), share: encodeShare({ ...state, name: clean }) };
  const next = [entry, ...list];
  return writeSaved(next) ? next : null;
}

export function deleteSavedStrategy(id: string): SavedStrategy[] {
  const next = loadSavedStrategies().filter((s) => s.id !== id);
  writeSaved(next);
  return next;
}

// ───────────────────────────── Timeline ─────────────────────────────

export interface TimePoint {
  at: Date;
  label: string;
  /** True on the expiry day (hourly points). */
  final: boolean;
}

const SESSION_HOURS = ["09:15", "10:15", "11:15", "12:15", "13:15", "14:15", "15:15"];

/**
 * Target-date timeline from now to the 15:30 IST expiry: now, each trading day's close until the day
 * before expiry, then hourly points on the expiry day and the expiry itself. Ascending, de-duplicated.
 */
export function targetTimeline(expiry: string, now: Date = new Date()): TimePoint[] {
  const exp = normalizeExpiry(expiry);
  const expiryAt = exp ? toISTDate(exp, "15:30") : null;
  if (!exp || !expiryAt || expiryAt.getTime() <= now.getTime()) return [{ at: now, label: "Now", final: true }];
  const out: TimePoint[] = [{ at: now, label: "Now", final: false }];
  const today = istDateString(now);
  let d = isTradingDay(today) ? today : addTradingDays(today, 1);
  for (let i = 0; i < 400 && d < exp; i++) {
    const close = toISTDate(d, "15:30");
    if (close.getTime() > now.getTime()) out.push({ at: close, label: `${shortDate(d)} close`, final: false });
    d = addTradingDays(d, 1);
  }
  for (const hh of SESSION_HOURS) {
    const at = toISTDate(exp, hh);
    if (at.getTime() > now.getTime()) out.push({ at, label: `Expiry day ${hh}`, final: true });
  }
  out.push({ at: expiryAt, label: "At expiry", final: true });
  return out.filter((p, i, arr) => i === 0 || p.at.getTime() > arr[i - 1].at.getTime());
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function shortDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}` : iso;
}

/**
 * Heat-table columns: now, trading-day closes, then expiry. When there are few closes left (expiry
 * week) the expiry-day hourly points fill the gap. Sampled evenly to at most maxCols.
 */
export function heatColumns(expiry: string, now: Date = new Date(), maxCols = 10): TimePoint[] {
  const all = targetTimeline(expiry, now);
  const closes = all.filter((p) => p.label === "Now" || p.label.endsWith("close") || p.label === "At expiry");
  const tl = closes.length >= Math.min(maxCols, 6) ? closes : all;
  if (tl.length <= maxCols) return tl;
  const first = tl[0];
  const last = tl[tl.length - 1];
  const middle = tl.slice(1, -1);
  const keep = Math.max(0, maxCols - 2);
  const picked: TimePoint[] = [];
  for (let i = 0; i < keep; i++) picked.push(middle[Math.round(((i + 1) * (middle.length - 1)) / (keep + 1))]);
  return [first, ...picked.filter((p, i, arr) => arr.indexOf(p) === i), last];
}

/** "Mon 20 Oct 14:15 IST" style label for a slider value. */
export function timeLabel(d: Date): string {
  const p = nowIST(d);
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return `${days[p.weekday]} ${shortDate(p.date)}, ${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")} IST`;
}

// ───────────────────────────── CSV ─────────────────────────────

function csvCell(v: string | number): string {
  const s = typeof v === "number" ? (Number.isFinite(v) ? String(Math.round(v * 100) / 100) : "") : v;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: Array<string | number>, rows: Array<Array<string | number>>): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\n");
}

// ───────────────────────────── Hotkeys ─────────────────────────────

/** True when a key event comes from a control that should keep its own keys. */
export function isTypingTarget(el: EventTarget | null): boolean {
  if (!el || typeof (el as HTMLElement).tagName !== "string") return false;
  const node = el as HTMLElement;
  const tag = node.tagName.toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON" || tag === "A") return true;
  if (node.isContentEditable) return true;
  const role = node.getAttribute?.("role") ?? "";
  return ["combobox", "slider", "switch", "tab", "menuitem", "option", "listbox", "textbox", "spinbutton", "checkbox", "radio"].includes(role);
}

// ───────────────────────────── Initial state (URL + draft) ─────────────────────────────

export type BasketMode = "replace" | "append";

export interface SharedSnapshot {
  pricedAt?: number;
  source?: ShareSource;
  spot?: number;
}

export interface InitialState {
  symbol: string;
  legs: BuilderLeg[];
  name: string;
  /** One-line toast about what came from the URL, or null. */
  message: string | null;
  /** True when the URL decided the symbol or legs (no default template). */
  fromParams: boolean;
  /** Set when the page opened from a ?s= share link: a frozen, read-only snapshot. */
  shared: SharedSnapshot | null;
  /** The draft that ?legs= replaced or extended, for "Undo (restore previous draft)". */
  previous: ShareState | null;
  /** Basket legs on other underlyings that were not loaded. */
  skipped: BuilderLeg[];
  /** Write the draft back to storage on change. False for the default template and shared snapshots. */
  persist: boolean;
}

export interface InitialInput {
  params: URLSearchParams;
  /** Decoded per-browser draft, if any. */
  draft: ShareState | null;
  /** Today's IST date (yyyy-mm-dd); expired draft legs are dropped. */
  today: string;
  lotSizeFor: (symbol: string, expiry: string) => number;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * Decide the builder's first state from the URL and the stored draft.
 *  - ?s=   opens a shared snapshot (read-only, prices frozen) and leaves the stored draft alone.
 *  - ?legs= replaces the draft by default (the old draft is kept in `previous` for undo);
 *           &mode=append adds to it when the underlying matches.
 *  - ?symbol= picks the underlying; a draft on another symbol is not loaded.
 * Basket legs on a second underlying are returned in `skipped`, never silently dropped.
 */
/**
 * An underlying the builder can price: one with a contract spec, or on the wider F&O stock list
 * (the symbol picker offers those too, flagged "lot size unverified"). Anything else, such as a
 * typo in a link, would load with an invented spot, lot size 1 and a generated sample chain.
 */
export function isKnownUnderlying(symbol: string): boolean {
  return !!getContractSpec(symbol) || fnoStocks.includes(symbol);
}

export function resolveInitialState({ params, draft, today, lotSizeFor }: InitialInput): InitialState {
  const rawSym = (params.get("symbol") || "").trim().toUpperCase();
  const symParam = rawSym && isKnownUnderlying(rawSym) ? rawSym : "";
  const notices: string[] = [];
  if (rawSym && !symParam) notices.push(`${rawSym.slice(0, 30)} is not an F&O underlying, so it was not opened.`);
  const shared = decodeShare(params.get("s"), lotSizeFor);
  if (shared && shared.legs.length) {
    return {
      symbol: shared.symbol,
      legs: shared.legs,
      name: shared.name || "Shared strategy",
      message: null,
      fromParams: true,
      shared: { pricedAt: shared.pricedAt, source: shared.source, spot: shared.spot },
      previous: null,
      skipped: [],
      persist: false,
    };
  }
  const draftLegs = (draft?.legs ?? []).filter((l) => l.expiry >= today);
  let symbol = symParam || draft?.symbol || "NIFTY";
  let legs = symParam && draft && draft.symbol !== symParam ? [] : draftLegs;
  let name = legs.length ? draft?.name || "" : "";
  let message: string | null = null;
  let previous: ShareState | null = null;
  let skipped: BuilderLeg[] = [];
  const parsed = parseLegsParam(params.get("legs"), lotSizeFor);
  const basket = parsed.filter((l) => isKnownUnderlying(l.symbol));
  const unknown = Array.from(new Set(parsed.filter((l) => !isKnownUnderlying(l.symbol)).map((l) => l.symbol)));
  if (unknown.length) {
    const n = parsed.length - basket.length;
    notices.push(`${plural(n, "leg")} on ${unknown.slice(0, 3).join(", ")} ${n === 1 ? "was" : "were"} dropped: not an F&O underlying.`);
  }
  // Where the legs came from: Ideas links say so (with the idea's name); everything else is the basket.
  const fromIdeas = params.get("from") === "ideas";
  const ideaName = fromIdeas ? (params.get("name") || "").trim().slice(0, 80) : "";
  const origin = fromIdeas ? `Ideas${ideaName ? `: ${ideaName}` : ""}` : "your basket";
  if (basket.length) {
    const mode: BasketMode = params.get("mode") === "append" ? "append" : "replace";
    const bSym = basket[0].symbol;
    const same = basket.filter((l) => l.symbol === bSym);
    skipped = basket.filter((l) => l.symbol !== bSym);
    if (legs.length) previous = { symbol, name, legs };
    if (mode === "append" && bSym === symbol && legs.length) {
      legs = [...legs, ...same];
      message = `Added ${plural(same.length, "leg")} from ${origin} to your ${symbol} draft.`;
    } else {
      const crossSymbol = mode === "append" && legs.length > 0 && bSym !== symbol;
      message = crossSymbol
        ? `Loaded ${plural(same.length, "leg")} on ${bSym}. Your ${symbol} draft was replaced because a strategy uses one underlying.`
        : `Loaded ${plural(same.length, "leg")} from ${origin}${legs.length ? ", replacing your draft" : ""}.`;
      legs = same;
      name = ideaName;
    }
    symbol = bSym;
  }
  if (notices.length) message = [message, ...notices].filter(Boolean).join(" ");
  return { symbol, legs, name, message, fromParams: basket.length > 0 || !!symParam, shared: null, previous, skipped, persist: legs.length > 0 };
}

/** Group skipped legs by underlying, in first-seen order. */
export function groupBySymbol(legs: BuilderLeg[]): Array<{ symbol: string; legs: BuilderLeg[] }> {
  const map = new Map<string, BuilderLeg[]>();
  for (const l of legs) map.set(l.symbol, [...(map.get(l.symbol) ?? []), l]);
  return Array.from(map, ([symbol, list]) => ({ symbol, legs: list }));
}

// ───────────────────────────── Heat-table footnote ─────────────────────────────

export type HeatColumnMode = "closes" | "hourly" | "mixed";

/** Largest calendar-day gap (IST dates) between consecutive columns. */
export function maxCalendarGap(columns: TimePoint[]): number {
  let gap = 0;
  for (let i = 1; i < columns.length; i++) {
    const d = calendarDaysBetween(istDateString(columns[i - 1].at), istDateString(columns[i].at));
    if (Number.isFinite(d)) gap = Math.max(gap, d);
  }
  return gap;
}

/** Footnote for the P&L table: what the columns are, plus a theta note across weekends and holidays. */
export function heatFootnote(columns: TimePoint[]): { mode: HeatColumnMode; columns: string; gapNote: string | null } {
  const hourly = columns.filter((c) => c.label.startsWith("Expiry day ")).length;
  const closes = columns.filter((c) => c.label.endsWith(" close")).length;
  const mode: HeatColumnMode = hourly > 0 && closes === 0 ? "hourly" : hourly > 0 ? "mixed" : "closes";
  const text =
    mode === "hourly"
      ? "Expiry day: columns are hourly points through the session (IST), ending at the 15:30 IST expiry."
      : mode === "mixed"
        ? "Columns are trading-day closes at 15:30 IST, then hourly points on expiry day."
        : "Columns are trading-day closes at 15:30 IST, then the expiry.";
  const gapNote =
    maxCalendarGap(columns) > 1
      ? "Some columns are more than one calendar day apart (a weekend or exchange holiday). Option value decays on calendar time, so those steps include the theta of the days the market is shut."
      : null;
  return { mode, columns: text, gapNote };
}
