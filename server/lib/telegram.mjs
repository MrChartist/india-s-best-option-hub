/**
 * Telegram Bot API notification helper for EC2 proxy & headless signal runner.
 * Sends formatted plain-text alerts directly from the Node.js server to
 * https://api.telegram.org/bot<TOKEN>/sendMessage without exposing tokens in browser CORS requests.
 */

const BOT_TOKEN_RE = /^\d{6,16}:[A-Za-z0-9_-]{20,80}$/;
const CHAT_ID_RE = /^(?:-?\d{5,24}|@[A-Za-z0-9_]{5,64})$/;

export function validateTelegramCredentials(botToken, chatId) {
  const token = String(botToken ?? "").trim();
  const chat = String(chatId ?? "").trim();
  if (!BOT_TOKEN_RE.test(token)) {
    return {
      ok: false,
      error: "Invalid Telegram Bot Token (expected format like 123456789:ABCdef...).",
    };
  }
  if (!CHAT_ID_RE.test(chat)) {
    return {
      ok: false,
      error: "Invalid Telegram Chat ID (expected numeric ID like 123456789, -100..., or @channel).",
    };
  }
  return { ok: true, botToken: token, chatId: chat };
}

export async function sendTelegramMessage({
  botToken,
  chatId,
  text,
  fetchImpl = globalThis.fetch,
}) {
  const checked = validateTelegramCredentials(botToken, chatId);
  if (!checked.ok) {
    throw new Error(checked.error);
  }
  const message = String(text ?? "").trim().slice(0, 4000);
  if (!message) {
    throw new Error("Telegram alert message cannot be empty.");
  }
  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch implementation unavailable for Telegram delivery.");
  }

  const endpoint = `https://api.telegram.org/bot${checked.botToken}/sendMessage`;
  const res = await fetchImpl(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      chat_id: checked.chatId,
      text: message,
      disable_web_page_preview: true,
    }),
    signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(10_000) : undefined,
  });

  const data = await res.json().catch(() => null);
  if (!res.ok || data?.ok === false) {
    const desc =
      (typeof data?.description === "string" && data.description) ||
      `Telegram API error (HTTP ${res.status})`;
    throw new Error(desc);
  }
  return {
    ok: true,
    messageId: data?.result?.message_id ?? null,
  };
}
