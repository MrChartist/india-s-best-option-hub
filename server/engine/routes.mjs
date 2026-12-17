/**
 * HTTP surface of the background engine, under /api/x/engine/*. The proxy calls
 * handleEngineRoute after its own checks (trusted client, allowed Origin, JSON body cap).
 *
 *   GET  status                 engine state, masked channel status
 *   GET  log?since=&limit=      trigger log page (seq cursor, oldest first)
 *   POST alerts                 { rules, channels?: { webhook, webhookUrl }, heartbeat? }
 *   POST paper                  { active, slippagePct, positions, orders, ackFillIds }
 *   POST enable                 { enabled }
 *   POST telegram               { token, chatId } | { clear: true }   (token is never echoed)
 *   POST telegram/test          sends a test message
 *
 * Answers use the /api/x envelope: { data, meta: { source: "engine", asOf } }.
 */
import { EngineInputError } from "./rules.mjs";

export const ENGINE_BODY_LIMIT = 256 * 1024;
export const ENGINE_POST_ROUTES = new Set(["alerts", "paper", "enable", "telegram", "telegram/test"]);
export const ENGINE_GET_ROUTES = new Set(["status", "log"]);

const ok = (data, now) => ({ status: 200, body: { data, meta: { source: "engine", asOf: now } } });
const fail = (status, code, reason, now) => ({ status, body: { data: null, code, meta: { source: "engine", asOf: now, stale: true, reason } } });

export async function handleEngineRoute(engine, { method, route, params, body, now = Date.now() }) {
  const isPost = ENGINE_POST_ROUTES.has(route);
  const isGet = ENGINE_GET_ROUTES.has(route);
  if (!isPost && !isGet) return fail(404, "NOT_FOUND", "Unknown engine route", now);
  if (isPost && method !== "POST") return fail(405, "METHOD", "Use POST with a JSON body", now);
  if (isGet && method !== "GET") return fail(405, "METHOD", "Use GET", now);
  if (!engine) return fail(503, "ENGINE_OFF", "The background engine is turned off on this proxy (ENGINE=off).", now);
  try {
    switch (route) {
      case "status":
        return ok(engine.status(), now);
      case "log": {
        const since = Number(params.get("since") ?? 0);
        const limit = Number(params.get("limit") ?? 100);
        if (!Number.isFinite(since) || since < 0) throw new EngineInputError("since must be a non-negative number");
        if (!Number.isFinite(limit) || limit < 1) throw new EngineInputError("limit must be a positive number");
        return ok(await engine.readLog({ since, limit }), now);
      }
      case "alerts":
        return ok(engine.syncAlerts(body), now);
      case "paper":
        return ok(engine.syncPaper(body), now);
      case "enable":
        if (typeof body?.enabled !== "boolean") throw new EngineInputError("enabled must be true or false");
        return ok(engine.setEnabled(body.enabled), now);
      case "telegram":
        return ok(engine.setTelegram(body), now);
      case "telegram/test": {
        const out = await engine.testTelegram();
        return ok({ ok: out.ok, error: out.ok ? undefined : out.error }, now);
      }
      default:
        return fail(404, "NOT_FOUND", "Unknown engine route", now);
    }
  } catch (e) {
    if (e instanceof EngineInputError) return fail(400, "INVALID", e.message, now);
    throw e;
  }
}
