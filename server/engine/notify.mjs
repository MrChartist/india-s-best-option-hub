/**
 * Outgoing notifications for the background engine: Telegram (Bot API sendMessage) and the
 * generic/Discord webhook the user set in the browser. With a per-rule floor, a global cap per
 * minute and event-id dedupe, so a noisy rule set cannot flood a chat.
 *
 * Secrets: the bot token and the webhook URL are never logged, never returned to a client, and are
 * scrubbed from every error message this module produces (`redact`).
 */

const TELEGRAM_API = "https://api.telegram.org";
export const TELEGRAM_TOKEN_RE = /^\d{5,15}:[A-Za-z0-9_-]{30,80}$/;
export const TELEGRAM_CHAT_RE = /^(-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/;
const SEND_TIMEOUT_MS = 10_000;

/** Replace every occurrence of each secret in `text` with "***". */
export function redact(text, secrets) {
  let out = String(text ?? "");
  for (const s of secrets) if (s && s.length >= 6) out = out.split(s).join("***");
  return out.slice(0, 300);
}

/** Masked chat id for display: "…1234" (never the whole id). */
export function maskChat(chatId) {
  const s = String(chatId ?? "");
  if (!s) return "";
  return `…${s.slice(-4)}`;
}

export function validateTelegram({ token, chatId }) {
  if (typeof token !== "string" || !TELEGRAM_TOKEN_RE.test(token.trim())) return "That bot token does not look right. It is the long value BotFather gave you, like 123456:ABC…";
  if (typeof chatId !== "string" && typeof chatId !== "number") return "Enter the chat id (a number, or @channelname).";
  if (!TELEGRAM_CHAT_RE.test(String(chatId).trim())) return "The chat id must be a number (groups start with -100) or @channelname.";
  return null;
}

/** Same rules as the browser (src/lib/alerts/channels.ts validateWebhookUrl). */
export function validateWebhookUrl(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return { ok: false, error: "Enter a webhook URL." };
  let u;
  try {
    u = new URL(s);
  } catch {
    return { ok: false, error: "That is not a valid URL." };
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return { ok: false, error: "Use an https:// URL (http is allowed only for localhost)." };
  if (u.username || u.password) return { ok: false, error: "Put credentials in the URL path or query, not before the host." };
  if (s.length > 2048) return { ok: false, error: "The URL is too long." };
  return { ok: true, url: u.toString() };
}

const isDiscord = (url) => /^https:\/\/(?:[a-z]+\.)?discord(?:app)?\.com\/api\/webhooks\//i.test(url);

/** Plain one-line text of an event, as the browser's webhook "text" field. */
export function eventText(e, test = false) {
  const t = new Date(e.ts).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false });
  return `${test ? "[TEST] " : ""}${e.title}: ${e.message} (${t} IST)`;
}

async function timed(fetchImpl, url, init) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), SEND_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Send one Telegram message. Resolves { ok: true } or { ok: false, error } and never throws; the
 * token never appears in the result (Telegram's own error text is passed through `redact`).
 */
export async function sendTelegram({ token, chatId, text }, fetchImpl = globalThis.fetch) {
  if (validateTelegram({ token, chatId })) return { ok: false, error: "Telegram is not set up correctly." };
  const secrets = [token, token.split(":")[1]];
  try {
    const res = await timed(fetchImpl, `${TELEGRAM_API}/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: String(chatId).trim(), text: String(text).slice(0, 4000), disable_web_page_preview: true }),
    });
    let json = null;
    try { json = await res.json(); } catch { /* not JSON */ }
    if (res.ok && json?.ok !== false) return { ok: true };
    const why = json?.description || `HTTP ${res.status}`;
    const hint = res.status === 401 ? " Check the bot token." : res.status === 400 || res.status === 403 ? " Check the chat id, and send /start to your bot (or add it to the group) first." : "";
    return { ok: false, error: redact(`Telegram said: ${why}.${hint}`, secrets), status: res.status };
  } catch (e) {
    return { ok: false, error: redact(e?.name === "AbortError" ? "Telegram did not answer within 10 s." : `Could not reach Telegram (${e?.message || "network error"}).`, secrets) };
  }
}

/** POST an event to the webhook. Discord webhooks get { content }, everything else the browser's JSON payload. */
export async function sendWebhook(url, event, fetchImpl = globalThis.fetch, test = false) {
  const v = validateWebhookUrl(url);
  if (!v.ok) return { ok: false, error: v.error };
  const text = eventText(event, test);
  const body = isDiscord(v.url)
    ? { content: text.slice(0, 1900) }
    : {
        source: "mr-chartist-terminal", kind: event.kind === "paper" ? "paper" : "alert", test, origin: "server",
        ruleId: event.ruleId, ruleType: event.type, symbol: event.symbol, title: event.title, message: event.message,
        tone: event.tone, firedAt: new Date(event.ts).toISOString(), text,
        disclaimer: "Educational alert from Option Hub by Mr. Chartist, not investment advice.",
      };
  try {
    const res = await timed(fetchImpl, v.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return res.ok ? { ok: true } : { ok: false, error: `Webhook answered HTTP ${res.status}.` };
  } catch (e) {
    return { ok: false, error: redact(e?.name === "AbortError" ? "Webhook did not answer within 10 s." : "Could not reach the webhook.", [v.url]) };
  }
}

/**
 * Rate limits and dedupe for outgoing notifications:
 *  - `seen(eventId)`: an event id already delivered within `dedupeMs` is dropped;
 *  - per-rule floor: one notification per rule per `perRuleMs` (on top of the rule's cooldown);
 *  - global: at most `perMinute` notifications in any 60 s window.
 */
export function createNotifyGate({ perMinute = 20, perRuleMs = 60_000, dedupeMs = 6 * 3600_000 } = {}) {
  const sent = [];
  const byRule = new Map();
  const ids = new Map();
  return {
    /** "ok", "duplicate", "rule-cooldown" or "rate-limited". Records the send when "ok". */
    admit(eventId, ruleId, now = Date.now()) {
      for (const [k, t] of ids) if (now - t > dedupeMs) ids.delete(k);
      if (ids.has(eventId)) return "duplicate";
      const last = byRule.get(ruleId);
      if (last !== undefined && now - last < perRuleMs) return "rule-cooldown";
      while (sent.length && now - sent[0] >= 60_000) sent.shift();
      if (sent.length >= perMinute) return "rate-limited";
      sent.push(now);
      byRule.set(ruleId, now);
      ids.set(eventId, now);
      return "ok";
    },
  };
}
