/**
 * Background evaluation of the synced alert rules (pure). Same semantics as the browser's
 * src/lib/alerts/evaluate.ts, built on the same primitives (shared/alertCore.mjs):
 *
 *  - Level rules (price, PCR, ATM IV) fire on a CROSSING between two readings.
 *  - Zone rules (OI change, strike, IV spike) fire when the value ENTERS the zone.
 *  - Chain rules re-evaluate only on newer data (`marketTs`), so a frozen chain never re-fires.
 *  - A snoozed rule keeps its memory current but does not fire; each rule then waits its cooldown.
 *
 * Event ids are `${ruleId}:${dataTs}`: one market reading can fire a rule at most once, which is
 * what the engine's dedupe keys on.
 */
import { coolingDown, crossed, finite, oiWall, zoneEntered } from "./shared/alertCore.mjs";
import { ANY_SYMBOL, isServerEvaluable } from "./rules.mjs";

const IN = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const fmt = (v) => IN.format(v);
const fmtInt = (v) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(v);

/** Current value a strike rule compares (NaN when the contract is not in the context). */
export function strikeValue(rule, m) {
  if (!m || m.expiry !== rule.expiry) return NaN;
  const q = m.quotes?.find((x) => x.strike === rule.strike);
  if (!q) return NaN;
  const leg = rule.side === "CE" ? q.ce : q.pe;
  if (rule.field === "premium") return leg.ltp > 0 ? leg.ltp : NaN;
  if (rule.field === "iv") return leg.iv > 0 ? leg.iv : NaN;
  return finite(leg.oiChange) ? leg.oiChange : NaN;
}

const FIELD_LABEL = { premium: "premium", iv: "IV", oiChange: "OI change" };
const fieldValue = (field, v) => (field === "premium" ? `₹${v.toFixed(2)}` : field === "iv" ? `${v.toFixed(2)}%` : fmtInt(v));

/**
 * The market a rule reads. Strike rules name their own expiry, which may not be the nearest one:
 * the engine also keys those chains as `${symbol}@${expiry}`.
 */
export function marketFor(rule, ctx) {
  if (rule.type === "strike_level") return ctx.markets?.[`${rule.symbol}@${rule.expiry}`] ?? ctx.markets?.[rule.symbol];
  return ctx.markets?.[rule.symbol];
}

function evalOne(rule, ctx, mem) {
  const m = marketFor(rule, ctx);
  switch (rule.type) {
    case "price_level": {
      if (!m || !(m.spot > 0)) return null;
      const c = crossed(mem.last, m.spot, rule.level, rule.direction);
      mem.last = m.spot;
      if (!c) return null;
      return { title: `${rule.symbol} ${c === "up" ? "crossed above" : "crossed below"} ${fmt(rule.level)}`, message: `Last ${fmt(m.spot)}.`, tone: c === "down" ? "bearish" : "bullish", value: m.spot };
    }
    case "pcr_cross": {
      if (!m || !finite(m.pcr)) return null;
      const c = crossed(mem.last, m.pcr, rule.level, rule.direction);
      mem.last = m.pcr;
      if (!c) return null;
      return { title: `${rule.symbol} PCR ${c === "up" ? "rose above" : "fell below"} ${rule.level.toFixed(2)}`, message: `PCR (OI) is now ${m.pcr.toFixed(2)}.`, tone: c === "down" ? "bearish" : "bullish", value: m.pcr };
    }
    case "iv_level": {
      if (!m || !finite(m.atmIv) || m.atmIv <= 0) return null;
      const c = crossed(mem.last, m.atmIv, rule.level, rule.direction);
      mem.last = m.atmIv;
      if (!c) return null;
      return { title: `${rule.symbol} ATM IV ${c === "up" ? "rose above" : "fell below"} ${fmt(rule.level)}%`, message: `ATM IV is now ${m.atmIv.toFixed(2)}%.`, tone: "warning", value: m.atmIv };
    }
    case "oi_change_strike": {
      const s = m?.strikes?.find((x) => x.strike === rule.strike);
      if (!s) return null;
      const ce = Math.abs(s.ceOiChg);
      const pe = Math.abs(s.peOiChg);
      const val = rule.side === "CE" ? ce : rule.side === "PE" ? pe : Math.max(ce, pe);
      if (!zoneEntered(mem, val > rule.threshold)) return null;
      const which = rule.side === "BOTH" ? (ce >= pe ? "CE" : "PE") : rule.side;
      const chg = which === "CE" ? s.ceOiChg : s.peOiChg;
      return { title: `${rule.symbol} ${fmtInt(rule.strike)} ${which} OI ${chg >= 0 ? "+" : "−"}${fmtInt(Math.abs(chg))}`, message: `OI change passed ${fmtInt(rule.threshold)} contracts.`, tone: "info", value: chg };
    }
    case "oi_wall_shift": {
      if (!m?.strikes?.length) return null;
      const ce = oiWall(m.strikes, "CE");
      const pe = oiWall(m.strikes, "PE");
      const msgs = [];
      let detail;
      if ((rule.side === "CE" || rule.side === "BOTH") && finite(mem.wallCe) && finite(ce) && ce !== mem.wallCe) {
        msgs.push(`Call wall ${fmtInt(mem.wallCe)} → ${fmtInt(ce)}`);
        detail = "CE";
      }
      if ((rule.side === "PE" || rule.side === "BOTH") && finite(mem.wallPe) && finite(pe) && pe !== mem.wallPe) {
        msgs.push(`Put wall ${fmtInt(mem.wallPe)} → ${fmtInt(pe)}`);
        detail = detail ?? "PE";
      }
      if (finite(ce)) mem.wallCe = ce;
      if (finite(pe)) mem.wallPe = pe;
      if (!msgs.length) return null;
      return { title: `${rule.symbol} OI wall moved`, message: msgs.join(" · "), tone: detail === "CE" ? "bearish" : "bullish", value: detail === "CE" ? ce : pe };
    }
    case "spot_cross_ref": {
      const ref = m?.maxPain;
      if (!m || !(m.spot > 0) || !finite(ref) || ref <= 0) return null;
      const sign = Math.sign(m.spot - ref);
      const prev = mem.lastSign;
      if (sign !== 0) mem.lastSign = sign;
      if (!finite(prev) || prev === 0 || sign === 0 || sign === prev) return null;
      return { title: `${rule.symbol} crossed ${sign > 0 ? "above" : "below"} max pain`, message: `Spot ${fmt(m.spot)} vs max pain ${fmtInt(ref)}.`, tone: sign > 0 ? "bullish" : "bearish", value: ref };
    }
    case "strike_level": {
      const cur = strikeValue(rule, m);
      if (!finite(cur)) return null;
      const met = rule.op === "gte" ? cur >= rule.value : cur <= rule.value;
      if (!zoneEntered(mem, met)) return null;
      return {
        title: `${rule.symbol} ${fmtInt(rule.strike)} ${rule.side} ${FIELD_LABEL[rule.field]} ${rule.op === "gte" ? "≥" : "≤"} ${fieldValue(rule.field, rule.value)}`,
        message: `Now ${fieldValue(rule.field, cur)}.`,
        tone: rule.field === "premium" ? (rule.op === "gte" ? "bullish" : "bearish") : "info",
        value: cur,
      };
    }
    case "atm_iv_spike": {
      if (!m || !finite(m.atmIv) || m.atmIv <= 0) return null;
      const windowMs = Math.max(1, rule.windowMin) * 60_000;
      const series = (mem.ivSeries ?? []).filter(([t]) => ctx.now - t <= windowMs);
      const lowest = series.reduce((mn, [, v]) => Math.min(mn, v), Infinity);
      series.push([m.ts || ctx.now, m.atmIv]);
      mem.ivSeries = series.slice(-200);
      const jump = finite(lowest) ? m.atmIv - lowest : 0;
      if (!zoneEntered(mem, jump >= rule.points)) return null;
      return { title: `${rule.symbol} ATM IV +${jump.toFixed(1)} pts`, message: `ATM IV ${m.atmIv.toFixed(1)}% (from ${lowest.toFixed(1)}% within ${rule.windowMin} min).`, tone: "warning", value: jump };
    }
    case "ban_entry": {
      if (!Array.isArray(ctx.banList)) return null;
      const now = [...new Set(ctx.banList.map((s) => String(s).toUpperCase()))];
      const before = mem.ban;
      mem.ban = now;
      if (rule.symbol === ANY_SYMBOL) {
        if (!before) return null;
        const added = now.filter((s) => !before.includes(s));
        if (!added.length) return null;
        return { title: `F&O ban: ${added.join(", ")}`, message: "New positions are not allowed in banned stocks; only reducing trades.", tone: "warning", value: now.length };
      }
      const wasIn = before ? before.includes(rule.symbol) : false;
      if (!now.includes(rule.symbol) || wasIn) return null;
      return { title: `${rule.symbol} entered the F&O ban`, message: "MWPL crossed 95%. Only position-reducing trades are allowed.", tone: "warning", value: now.length };
    }
    default:
      return null;
  }
}

/** Chain rules (everything except the ban list) only re-evaluate on newer market data. */
const needsChain = (rule) => rule.type !== "ban_entry";

/**
 * Evaluate every enabled, server-evaluable rule against `ctx` ({ now, markets, banList }).
 * Returns { events, state }; the input state is not mutated.
 */
export function evaluateServerRules(rules, ctx, state = {}) {
  const next = {};
  const events = [];
  for (const rule of rules ?? []) {
    if (!rule?.id) continue;
    const prev = state[rule.id] ?? {};
    const mem = { ...prev, ivSeries: prev.ivSeries ? [...prev.ivSeries] : undefined, ban: prev.ban ? [...prev.ban] : undefined };
    next[rule.id] = mem;
    if (!rule.enabled || !isServerEvaluable(rule)) continue;
    let dataTs = ctx.now;
    if (needsChain(rule)) {
      const m = marketFor(rule, ctx);
      if (!m) continue;
      if (mem.marketTs !== undefined && m.ts <= mem.marketTs) continue;
      mem.marketTs = m.ts;
      dataTs = m.ts;
    }
    const hit = evalOne(rule, ctx, mem);
    if (!hit) continue;
    if (finite(rule.snoozeUntil) && ctx.now < rule.snoozeUntil) continue;
    if (coolingDown(mem.lastFiredAt, ctx.now, rule.cooldownMin)) continue;
    mem.lastFiredAt = ctx.now;
    events.push({
      id: `${rule.id}:${dataTs}`,
      ruleId: rule.id,
      type: rule.type,
      symbol: rule.symbol,
      ts: ctx.now,
      dataTs,
      title: rule.label ? `${rule.label}: ${hit.title}` : hit.title,
      message: hit.message,
      tone: hit.tone,
      value: hit.value,
    });
  }
  return { events, state: next };
}
