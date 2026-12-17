/**
 * Own end-of-day IV and skew history (one row per symbol per trading day).
 *
 * Rows are derived from real chains only: the snapshot recorder's last line per expiry for a day,
 * or the closing chain fetched after 15:35 IST. Nothing is interpolated across days: a trading day
 * with no row is reported as a gap by listIvHistoryGaps(), never filled in.
 *
 * Every IV here is solved from the option's own price with the proxy's Black-Scholes solver
 * (server/lib/blackScholes.mjs computeIVAndGreeks: bisection IV, then delta from that IV), not
 * copied from the broker's IV field, so rows from Dhan and NSE chains are comparable.
 *
 * Row (v: 1), all IVs in percent:
 *   { v, date, symbol, ts, spot, source: "snapshot" | "chain",
 *     expiries: { near, next, monthly }: { expiry, dte } | null,
 *     atm: { near, next, monthly }: number | null,          ATM IV (IV at K = spot on the OTM smile)
 *     iv30: number | null,                                   constant-maturity 30-day ATM IV
 *     skewExpiry, skewDte,                                   the expiry closest to 30 days
 *     iv25c, iv25p, rr25, bf25: number | null,               25-delta call/put IV, RR = C − P, BF = (C + P)/2 − ATM
 *     moneyness: { "90", "95", "100", "105", "110" }: number | null   IV at K = m% of spot (skew expiry)
 *     pcr: number | null, maxPain: number | null, pcrExpiry }        near expiry, by open interest
 *
 * Storage: NDJSON, one file per symbol (<dir>/<SYMBOL>.ndjson), rows sorted by date, rewritten
 * atomically on every change and pruned to IV_HISTORY_RETENTION_DAYS (2 years).
 */
import { promises as fsp, createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { computeIVAndGreeks, daysBetween } from "./blackScholes.mjs";

export const IV_HISTORY_VERSION = 1;
export const IV_HISTORY_RETENTION_DAYS = 730;
/** Days of own history before IV rank and percentile prefer it over other sources. */
export const IV_HISTORY_MIN_RANK_DAYS = 60;
export const MONEYNESS_POINTS = [90, 95, 100, 105, 110];
/** Earliest IST time the end-of-day row is taken (minutes after midnight): 15:35. */
export const EOD_MINUTE = 15 * 60 + 35;

const SYMBOL_RE = /^[A-Z0-9&-]{1,20}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const IST_MS = 330 * 60000;

const finite = (v) => typeof v === "number" && Number.isFinite(v);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const round = (v, d = 2) => (finite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

export const istDateOf = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
export function istMinuteOf(ms) {
  const d = new Date(ms + IST_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}
export function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const weekday = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();
export const isWeekday = (iso) => weekday(iso) !== 0 && weekday(iso) !== 6;

/**
 * A monthly expiry is the last expiry of its kind in its calendar month: one week later is already
 * next month. Holds for holiday-shifted expiries too, and needs no expiry list.
 */
export function isMonthlyExpiry(iso) {
  if (!ISO_RE.test(String(iso))) return false;
  return addDays(iso, 7).slice(0, 7) !== String(iso).slice(0, 7);
}

/**
 * Near, next and monthly expiries for a trading date. Only expiries strictly after `date` count
 * (an expiring contract has no usable IV at the close). Monthly is the first monthly expiry at
 * least 7 calendar days out, so it rolls a week before it expires.
 */
export function pickExpiries(expiries, date) {
  const list = [...new Set((expiries || []).filter((e) => ISO_RE.test(String(e)) && e > date))].sort();
  const monthly = list.find((e) => isMonthlyExpiry(e) && e >= addDays(date, 7)) ?? null;
  return { near: list[0] ?? null, next: list[1] ?? null, monthly };
}

// ── Snapshot lines (the recorder's NDJSON tuple format) ──

/**
 * Decode one recorder line. Tuples are [strike, side (0 CE, 1 PE), ltp, oi, volume, iv%, bid, ask,
 * bidQty, askQty]. Returns null for anything malformed.
 */
export function decodeRecorderLine(text) {
  let o;
  try { o = JSON.parse(text); } catch { return null; }
  if (!o || o.v !== 1 || !finite(o.ts) || typeof o.symbol !== "string" || !ISO_RE.test(String(o.expiry)) || !Array.isArray(o.rows)) return null;
  const rows = [];
  for (const t of o.rows) {
    if (!Array.isArray(t) || t.length < 8 || !(num(t[0]) > 0)) continue;
    rows.push({ strike: num(t[0]), side: t[1] === 1 ? "PE" : "CE", ltp: num(t[2]), oi: num(t[3]), vol: num(t[4]), bid: num(t[6]), ask: num(t[7]) });
  }
  return { ts: o.ts, symbol: o.symbol, expiry: o.expiry, spot: num(o.spot), source: typeof o.source === "string" ? o.source : "unknown", rows };
}

/** Same snapshot shape from a normalised chain ([{ strikePrice, ce, pe }]). */
export function chainToSnapshot({ ts, symbol, expiry, spot, source, chain }) {
  const rows = [];
  for (const r of Array.isArray(chain) ? chain : []) {
    const strike = num(r?.strikePrice);
    if (!(strike > 0)) continue;
    for (const [side, leg] of [["CE", r.ce], ["PE", r.pe]]) {
      if (!leg) continue;
      rows.push({ strike, side, ltp: num(leg.ltp), oi: num(leg.oi), vol: num(leg.volume), bid: num(leg.bidPrice), ask: num(leg.askPrice) });
    }
  }
  return { ts, symbol, expiry, spot: num(spot), source: source || "unknown", rows };
}

// ── Per-expiry maths ──

/** Price used for the IV solve: last traded, else a two-sided mid. */
function legPrice(r) {
  if (r.ltp > 0) return r.ltp;
  if (r.bid > 0 && r.ask > 0 && r.ask >= r.bid) return (r.bid + r.ask) / 2;
  return 0;
}

/**
 * The OTM smile of one snapshot: puts at strikes ≤ spot, calls at strikes ≥ spot, each with its
 * solved IV (percent) and its delta at that IV. Legs whose price cannot be solved are left out.
 */
export function otmSmile(snap, now = snap.ts) {
  const spot = snap.spot;
  const dte = daysBetween(new Date(now), snap.expiry);
  if (!(spot > 0) || !(dte > 0)) return { dte, points: [] };
  const points = [];
  for (const r of snap.rows) {
    const otm = r.side === "CE" ? r.strike >= spot : r.strike <= spot;
    if (!otm) continue;
    const price = legPrice(r);
    if (!(price > 0)) continue;
    const g = computeIVAndGreeks({ ltp: price, spot, strike: r.strike, daysToExpiry: dte, type: r.side });
    if (!(g.iv > 0) || !finite(g.delta)) continue;
    points.push({ strike: r.strike, side: r.side, iv: g.iv, delta: g.delta });
  }
  points.sort((a, b) => a.strike - b.strike || (a.side < b.side ? -1 : 1));
  return { dte, points };
}

/** Linear interpolation of y at x over points sorted by x; null outside the range (no extrapolation). */
export function interpolate(pts, x) {
  if (!pts.length || !finite(x)) return null;
  if (x < pts[0].x || x > pts[pts.length - 1].x) return null;
  for (let i = 0; i < pts.length; i++) {
    if (pts[i].x === x) return pts[i].y;
    if (i > 0 && x < pts[i].x) {
      const a = pts[i - 1];
      const b = pts[i];
      return a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
    }
  }
  return null;
}

/** IV at a strike on the OTM smile (a strike with both an OTM put and call, i.e. K = spot, averages them). */
export function ivAtStrike(points, strike) {
  const by = new Map();
  for (const p of points) {
    const e = by.get(p.strike) || { s: 0, n: 0 };
    e.s += p.iv;
    e.n += 1;
    by.set(p.strike, e);
  }
  const pts = [...by.entries()].map(([x, e]) => ({ x, y: e.s / e.n })).sort((a, b) => a.x - b.x);
  return interpolate(pts, strike);
}

/**
 * IV at a target delta (0.25 for the 25-delta call, −0.25 for the put), interpolated linearly in
 * delta between the two OTM strikes that bracket it. null when no pair of strikes brackets it.
 */
export function ivAtDelta(points, target) {
  const side = target > 0 ? "CE" : "PE";
  const pts = points
    .filter((p) => p.side === side && (target > 0 ? p.delta > 0 && p.delta < 1 : p.delta < 0 && p.delta > -1))
    .map((p) => ({ x: p.delta, y: p.iv }))
    .sort((a, b) => a.x - b.x);
  // Deltas are monotone in strike; drop any non-monotone duplicate so the bracket is well defined.
  const clean = pts.filter((p, i) => i === 0 || p.x > pts[i - 1].x);
  return interpolate(clean, target);
}

/** Max pain: the strike that minimises the total intrinsic value paid to option holders. */
export function maxPainOf(rows) {
  const strikes = [...new Set(rows.map((r) => r.strike))].sort((a, b) => a - b);
  let best = null;
  let bestPain = Infinity;
  for (const p of strikes) {
    let pain = 0;
    for (const r of rows) {
      if (!(r.oi > 0)) continue;
      pain += r.side === "CE" ? r.oi * Math.max(0, p - r.strike) : r.oi * Math.max(0, r.strike - p);
    }
    if (pain < bestPain) {
      bestPain = pain;
      best = p;
    }
  }
  return best;
}

/** Put-call ratio by open interest; null when there is no call OI. */
export function pcrOf(rows) {
  let c = 0;
  let p = 0;
  for (const r of rows) {
    if (r.side === "CE") c += Math.max(0, r.oi);
    else p += Math.max(0, r.oi);
  }
  return c > 0 ? p / c : null;
}

/** Everything one expiry contributes to a row. */
export function expiryMetrics(snap, now = snap.ts) {
  const { dte, points } = otmSmile(snap, now);
  const atmIv = snap.spot > 0 ? ivAtStrike(points, snap.spot) : null;
  const iv25c = ivAtDelta(points, 0.25);
  const iv25p = ivAtDelta(points, -0.25);
  const moneyness = {};
  for (const m of MONEYNESS_POINTS) moneyness[String(m)] = round(snap.spot > 0 ? ivAtStrike(points, (snap.spot * m) / 100) : null);
  return {
    expiry: snap.expiry,
    dte: round(dte, 3),
    atmIv: round(atmIv),
    iv25c: round(iv25c),
    iv25p: round(iv25p),
    rr25: iv25c !== null && iv25p !== null ? round(iv25c - iv25p) : null,
    bf25: iv25c !== null && iv25p !== null && atmIv !== null ? round((iv25c + iv25p) / 2 - atmIv) : null,
    moneyness,
    pcr: round(pcrOf(snap.rows), 3),
    maxPain: maxPainOf(snap.rows),
    points: points.length,
  };
}

/** Constant-maturity IV by linear interpolation in total variance, flat outside (as src/lib/options constantMaturityIV). */
export function constantMaturityIv(pts, targetDays = 30) {
  const p = pts.filter((x) => finite(x.dte) && x.dte > 0 && finite(x.iv) && x.iv > 0).sort((a, b) => a.dte - b.dte);
  if (!p.length) return null;
  if (targetDays <= p[0].dte) return p[0].iv;
  if (targetDays >= p[p.length - 1].dte) return p[p.length - 1].iv;
  for (let i = 1; i < p.length; i++) {
    if (targetDays <= p[i].dte) {
      const a = p[i - 1];
      const b = p[i];
      const wa = a.iv * a.iv * a.dte;
      const wb = b.iv * b.iv * b.dte;
      const w = wa + ((wb - wa) * (targetDays - a.dte)) / (b.dte - a.dte);
      return w > 0 ? Math.sqrt(w / targetDays) : null;
    }
  }
  return null;
}

/**
 * One end-of-day row from the day's last snapshot per expiry. Returns null when no expiry yields
 * an ATM IV (nothing real to store).
 */
export function deriveEodRow({ symbol, date, snapshots, source = "snapshot", expiryList = null }) {
  const byExpiry = new Map();
  for (const s of snapshots || []) {
    if (!s || !ISO_RE.test(String(s.expiry)) || !(s.spot > 0)) continue;
    const prev = byExpiry.get(s.expiry);
    if (!prev || s.ts > prev.ts) byExpiry.set(s.expiry, s);
  }
  // The full expiry list (when known) decides which contract is near, next and monthly; an expiry
  // whose chain is missing stays empty rather than letting a later one take its slot.
  const pick = pickExpiries(Array.isArray(expiryList) && expiryList.length ? expiryList : [...byExpiry.keys()], date);
  const metrics = new Map();
  for (const e of [pick.near, pick.next, pick.monthly]) {
    if (e && byExpiry.has(e) && !metrics.has(e)) metrics.set(e, expiryMetrics(byExpiry.get(e)));
  }
  const usable = [...metrics.values()].filter((m) => m.atmIv !== null);
  if (!usable.length) return null;
  const ref = byExpiry.get(usable[0].expiry);
  const latest = [...byExpiry.values()].reduce((a, b) => (b.ts > a.ts ? b : a));
  // Skew and moneyness come from the expiry closest to 30 days (ties: the longer one).
  const skew = usable.slice().sort((a, b) => Math.abs(a.dte - 30) - Math.abs(b.dte - 30) || b.dte - a.dte)[0];
  const slot = (e) => (e && metrics.has(e) ? { expiry: e, dte: metrics.get(e).dte } : null);
  const atm = (e) => (e && metrics.has(e) ? metrics.get(e).atmIv : null);
  const near = pick.near && metrics.has(pick.near) ? metrics.get(pick.near) : null;
  return {
    v: IV_HISTORY_VERSION,
    date,
    symbol,
    ts: latest.ts,
    spot: round(ref.spot),
    source,
    expiries: { near: slot(pick.near), next: slot(pick.next), monthly: slot(pick.monthly) },
    atm: { near: atm(pick.near), next: atm(pick.next), monthly: atm(pick.monthly) },
    iv30: round(constantMaturityIv(usable.map((m) => ({ dte: m.dte, iv: m.atmIv })))),
    skewExpiry: skew.expiry,
    skewDte: skew.dte,
    iv25c: skew.iv25c,
    iv25p: skew.iv25p,
    rr25: skew.rr25,
    bf25: skew.bf25,
    moneyness: skew.moneyness,
    pcr: near ? near.pcr : null,
    maxPain: near ? near.maxPain : null,
    pcrExpiry: near ? near.expiry : null,
  };
}

// ── Store ──

export const ivHistoryFile = (dir, symbol) => join(dir, `${symbol}.ndjson`);

function validRow(o) {
  return !!o && o.v === IV_HISTORY_VERSION && ISO_RE.test(String(o.date)) && typeof o.symbol === "string" && finite(o.ts);
}

/** All rows for a symbol, oldest first, one per date. Missing or unreadable file → []. */
export async function readIvHistory(dir, symbol) {
  let text = "";
  try { text = await fsp.readFile(ivHistoryFile(dir, symbol), "utf8"); } catch { return []; }
  const byDate = new Map();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (validRow(o)) byDate.set(o.date, o);
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * Merge rows into a symbol's file. Existing dates are kept unless `replace` is true. Rows older than
 * the retention window are dropped. Written atomically (temp file + rename) only when it changed.
 */
export async function upsertIvRows(dir, symbol, rows, { replace = false, now = Date.now(), retentionDays = IV_HISTORY_RETENTION_DAYS } = {}) {
  if (!SYMBOL_RE.test(symbol)) throw new Error(`Invalid symbol ${symbol}`);
  const existing = await readIvHistory(dir, symbol);
  const byDate = new Map(existing.map((r) => [r.date, r]));
  let added = 0;
  for (const r of rows) {
    if (!validRow(r) || r.symbol !== symbol) continue;
    if (byDate.has(r.date) && !replace) continue;
    if (byDate.has(r.date) && JSON.stringify(byDate.get(r.date)) === JSON.stringify(r)) continue;
    byDate.set(r.date, r);
    added++;
  }
  const cutoff = addDays(istDateOf(now), -retentionDays);
  const kept = [...byDate.values()].filter((r) => r.date >= cutoff).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (added === 0 && kept.length === existing.length) return { added: 0, total: kept.length };
  await fsp.mkdir(dir, { recursive: true });
  const file = ivHistoryFile(dir, symbol);
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, kept.map((r) => JSON.stringify(r)).join("\n") + (kept.length ? "\n" : ""), "utf8");
  await fsp.rename(tmp, file);
  return { added, total: kept.length };
}

/**
 * Trading days in [from, to] (weekdays that are not in `holidays`) with no row. Never filled in:
 * the caller shows them as gaps.
 */
export function listIvHistoryGaps(dates, { from, to, holidays = [] }) {
  if (!ISO_RE.test(String(from)) || !ISO_RE.test(String(to)) || from > to) return [];
  const have = new Set(dates);
  const off = new Set(holidays);
  const gaps = [];
  for (let d = from; d <= to && gaps.length < 800; d = addDays(d, 1)) {
    if (isWeekday(d) && !off.has(d) && !have.has(d)) gaps.push(d);
  }
  return gaps;
}

/** Summary used by the recorder settings card: per-symbol day counts and the earliest date. */
export async function ivHistorySummary(dir) {
  let names = [];
  try { names = await fsp.readdir(dir); } catch { return { symbols: 0, since: null, until: null, perSymbol: [] }; }
  const perSymbol = [];
  for (const f of names.sort()) {
    const m = /^([A-Z0-9&-]{1,20})\.ndjson$/.exec(f);
    if (!m) continue;
    const rows = await readIvHistory(dir, m[1]);
    if (!rows.length) continue;
    perSymbol.push({ symbol: m[1], days: rows.length, from: rows[0].date, to: rows[rows.length - 1].date });
  }
  const since = perSymbol.reduce((a, s) => (a === null || s.from < a ? s.from : a), null);
  const until = perSymbol.reduce((a, s) => (a === null || s.to > a ? s.to : a), null);
  return { symbols: perSymbol.length, since, until, perSymbol };
}

// ── Backfill from the recorder's snapshot files ──

const EXPIRY_RE = /"expiry":"([^"\\]*)"/;

/** The last recorded line per expiry in one day file, decoded. Unreadable file → []. */
export async function lastSnapshotsOfDay(file) {
  const last = new Map();
  const stream = createReadStream(file, { encoding: "utf8" });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      const m = EXPIRY_RE.exec(line);
      if (m && ISO_RE.test(m[1])) last.set(m[1], line);
    }
  } catch {
    return [];
  } finally {
    lines.close();
    stream.destroy();
  }
  return [...last.values()].map(decodeRecorderLine).filter(Boolean);
}

/**
 * Derive a row for every recorded day that has none yet. Today counts only after 15:35 IST.
 * Idempotent: dates already in the history are skipped, so a second run adds nothing.
 */
export async function backfillIvHistory({ recordDir, ivDir, symbols = null, now = Date.now() }) {
  const today = istDateOf(now);
  const todayDone = istMinuteOf(now) >= EOD_MINUTE;
  const out = { added: 0, scanned: 0, symbols: [] };
  let dirs = [];
  try { dirs = await fsp.readdir(recordDir); } catch { return out; }
  for (const sym of dirs.sort()) {
    if (!SYMBOL_RE.test(sym) || (symbols && !symbols.includes(sym))) continue;
    let files = [];
    try { files = await fsp.readdir(join(recordDir, sym)); } catch { continue; }
    const have = new Set((await readIvHistory(ivDir, sym)).map((r) => r.date));
    const rows = [];
    for (const f of files.sort()) {
      const m = /^(\d{4}-\d{2}-\d{2})\.ndjson$/.exec(f);
      if (!m || have.has(m[1]) || m[1] > today || (m[1] === today && !todayDone)) continue;
      out.scanned++;
      const snaps = (await lastSnapshotsOfDay(join(recordDir, sym, f))).filter((s) => s.symbol === sym);
      const row = deriveEodRow({ symbol: sym, date: m[1], snapshots: snaps, source: "snapshot" });
      if (row) rows.push(row);
    }
    if (rows.length) {
      const r = await upsertIvRows(ivDir, sym, rows, { now });
      out.added += r.added;
      out.symbols.push(sym);
    }
  }
  return out;
}

/** Validate /api/x/iv-history params: symbol required, days 5–730 (default 365). */
export function parseIvHistoryQuery(params) {
  const get = (k) => (typeof params?.get === "function" ? params.get(k) : params?.[k]);
  const symbol = String(get("symbol") ?? "").trim().toUpperCase();
  if (!SYMBOL_RE.test(symbol)) return { error: `Invalid symbol: ${String(get("symbol") ?? "").slice(0, 30)}` };
  const raw = get("days");
  let days = 365;
  if (raw !== null && raw !== undefined && raw !== "") {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 5 || n > IV_HISTORY_RETENTION_DAYS) return { error: `days must be an integer between 5 and ${IV_HISTORY_RETENTION_DAYS}` };
    days = n;
  }
  return { symbol, days };
}

/**
 * The /api/x/iv-history payload for rows already read from disk. Gaps cover trading days from the
 * first row in the window up to yesterday (today is never a gap: its row is written after 15:35).
 */
export function ivHistoryPayload({ symbol, days, rows, holidays, now = Date.now() }) {
  const today = istDateOf(now);
  const from = addDays(today, -days);
  const inWindow = rows.filter((r) => r.date >= from && r.date <= today);
  const gaps = inWindow.length ? listIvHistoryGaps(inWindow.map((r) => r.date), { from: inWindow[0].date, to: addDays(today, -1), holidays: holidays || [] }) : [];
  return {
    symbol,
    days,
    from,
    to: today,
    count: inWindow.length,
    minDaysForRank: IV_HISTORY_MIN_RANK_DAYS,
    ready: inWindow.length >= IV_HISTORY_MIN_RANK_DAYS,
    since: inWindow[0]?.date ?? null,
    holidaysKnown: Array.isArray(holidays),
    gaps,
    rows: inWindow,
  };
}
