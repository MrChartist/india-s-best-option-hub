/**
 * Persistent server-side credential store for EC2 / local headless operation.
 *
 * Writes broker API keys/tokens (Upstox, Dhan) and Telegram Bot credentials to a
 * private gitignored JSON file (`chmod 0600`) so credentials survive browser closes,
 * incognito sessions, and Node/EC2 restarts.
 *
 * Secrets are NEVER returned in status summaries (`summarizeServerCreds` returns booleans
 * and last-4 masks only).
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

function maskTail(val) {
  const s = String(val ?? "").trim();
  if (!s) return "";
  if (s.length <= 4) return "••••";
  return `••••${s.slice(-4)}`;
}

export function defaultServerCredsPath(rootDir = process.cwd()) {
  const base = process.env.RECORD_DIR ? resolve(process.env.RECORD_DIR) : resolve(rootDir, "data");
  return resolve(base, ".server-creds.json");
}

function sanitiseStore(raw) {
  const out = {};
  if (raw?.upstox && typeof raw.upstox === "object") {
    const apiKey = String(raw.upstox.apiKey ?? "").trim();
    const apiSecret = String(raw.upstox.apiSecret ?? "").trim();
    const accessToken = String(raw.upstox.accessToken ?? "").trim();
    if (apiKey || apiSecret || accessToken) {
      out.upstox = {
        apiKey,
        apiSecret,
        accessToken,
        updatedAt: typeof raw.upstox.updatedAt === "string" ? raw.upstox.updatedAt : new Date().toISOString(),
      };
    }
  }
  if (raw?.dhan && typeof raw.dhan === "object") {
    const clientId = String(raw.dhan.clientId ?? "").trim();
    const accessToken = String(raw.dhan.accessToken ?? "").trim();
    if (clientId || accessToken) {
      out.dhan = {
        clientId,
        accessToken,
        updatedAt: typeof raw.dhan.updatedAt === "string" ? raw.dhan.updatedAt : new Date().toISOString(),
      };
    }
  }
  if (raw?.telegram && typeof raw.telegram === "object") {
    const botToken = String(raw.telegram.botToken ?? "").trim();
    const chatId = String(raw.telegram.chatId ?? "").trim();
    if (botToken && chatId) {
      out.telegram = {
        botToken,
        chatId,
        updatedAt: typeof raw.telegram.updatedAt === "string" ? raw.telegram.updatedAt : new Date().toISOString(),
      };
    }
  }
  return out;
}

export function loadServerCreds(filePath = defaultServerCredsPath()) {
  try {
    if (!existsSync(filePath)) return {};
    const parsed = JSON.parse(readFileSync(filePath, "utf-8"));
    return sanitiseStore(parsed);
  } catch {
    return {};
  }
}

export function saveServerCreds(patch = {}, filePath = defaultServerCredsPath()) {
  const current = loadServerCreds(filePath);
  const next = { ...current };
  const now = new Date().toISOString();

  if (patch.upstox && typeof patch.upstox === "object") {
    const prev = current.upstox || {};
    const apiKey = patch.upstox.apiKey !== undefined ? String(patch.upstox.apiKey).trim() : (prev.apiKey || "");
    const apiSecret = patch.upstox.apiSecret !== undefined ? String(patch.upstox.apiSecret).trim() : (prev.apiSecret || "");
    const accessToken = patch.upstox.accessToken !== undefined ? String(patch.upstox.accessToken).trim() : (prev.accessToken || "");
    if (apiKey || apiSecret || accessToken) {
      next.upstox = { apiKey, apiSecret, accessToken, updatedAt: now };
    }
  }

  if (patch.dhan && typeof patch.dhan === "object") {
    const prev = current.dhan || {};
    const clientId = patch.dhan.clientId !== undefined ? String(patch.dhan.clientId).trim() : (prev.clientId || "");
    const accessToken = patch.dhan.accessToken !== undefined ? String(patch.dhan.accessToken).trim() : (prev.accessToken || "");
    if (clientId || accessToken) {
      next.dhan = { clientId, accessToken, updatedAt: now };
    }
  }

  if (patch.telegram && typeof patch.telegram === "object") {
    const botToken = String(patch.telegram.botToken ?? "").trim();
    const chatId = String(patch.telegram.chatId ?? "").trim();
    if (botToken && chatId) {
      next.telegram = { botToken, chatId, updatedAt: now };
    }
  }

  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(next, null, 2)}\n`, { encoding: "utf-8", mode: 0o600 });
  renameSync(tmpPath, filePath);
  try {
    chmodSync(filePath, 0o600);
  } catch {
    /* chmod best-effort on Windows */
  }
  return next;
}

export function clearServerCredsSection(section, filePath = defaultServerCredsPath(), env = process.env) {
  const current = loadServerCreds(filePath);
  if (section === "all") {
    delete current.upstox;
    delete current.dhan;
    delete current.telegram;
    delete env.UPSTOX_API_KEY;
    delete env.UPSTOX_API_SECRET;
    delete env.UPSTOX_ACCESS_TOKEN;
    delete env.DHAN_CLIENT_ID;
    delete env.DHAN_ACCESS_TOKEN;
    delete env.TELEGRAM_BOT_TOKEN;
    delete env.TELEGRAM_CHAT_ID;
  } else if (section === "upstox") {
    delete current.upstox;
    delete env.UPSTOX_API_KEY;
    delete env.UPSTOX_API_SECRET;
    delete env.UPSTOX_ACCESS_TOKEN;
  } else if (section === "dhan") {
    delete current.dhan;
    delete env.DHAN_CLIENT_ID;
    delete env.DHAN_ACCESS_TOKEN;
  } else if (section === "telegram") {
    delete current.telegram;
    delete env.TELEGRAM_BOT_TOKEN;
    delete env.TELEGRAM_CHAT_ID;
  }

  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(current, null, 2)}\n`, { encoding: "utf-8", mode: 0o600 });
  renameSync(tmpPath, filePath);
  try {
    chmodSync(filePath, 0o600);
  } catch {
    /* ignore on Windows */
  }
  return current;
}

export function applyServerCredsToEnv(creds = {}, env = process.env) {
  if (creds.upstox) {
    if (creds.upstox.apiKey) env.UPSTOX_API_KEY = creds.upstox.apiKey;
    if (creds.upstox.apiSecret) env.UPSTOX_API_SECRET = creds.upstox.apiSecret;
    if (creds.upstox.accessToken) env.UPSTOX_ACCESS_TOKEN = creds.upstox.accessToken;
  }
  if (creds.dhan) {
    if (creds.dhan.clientId) env.DHAN_CLIENT_ID = creds.dhan.clientId;
    if (creds.dhan.accessToken) env.DHAN_ACCESS_TOKEN = creds.dhan.accessToken;
  }
  if (creds.telegram) {
    if (creds.telegram.botToken) env.TELEGRAM_BOT_TOKEN = creds.telegram.botToken;
    if (creds.telegram.chatId) env.TELEGRAM_CHAT_ID = creds.telegram.chatId;
  }
}

export function summarizeServerCreds(env = process.env, filePath = defaultServerCredsPath()) {
  const stored = loadServerCreds(filePath);
  const upxKey = String(env.UPSTOX_API_KEY || stored.upstox?.apiKey || "").trim();
  const upxSecret = String(env.UPSTOX_API_SECRET || stored.upstox?.apiSecret || "").trim();
  const upxTok = String(env.UPSTOX_ACCESS_TOKEN || stored.upstox?.accessToken || "").trim();

  const dhanId = String(env.DHAN_CLIENT_ID || stored.dhan?.clientId || "").trim();
  const dhanTok = String(env.DHAN_ACCESS_TOKEN || stored.dhan?.accessToken || "").trim();

  const tgTok = String(env.TELEGRAM_BOT_TOKEN || stored.telegram?.botToken || "").trim();
  const tgChat = String(env.TELEGRAM_CHAT_ID || stored.telegram?.chatId || "").trim();

  return {
    upstox: {
      configured: Boolean(upxTok),
      apiKeyMasked: maskTail(upxKey),
      hasApiSecret: Boolean(upxSecret),
      hasAccessToken: Boolean(upxTok),
      ...(stored.upstox?.updatedAt ? { updatedAt: stored.upstox.updatedAt } : {}),
    },
    dhan: {
      configured: Boolean(dhanId && dhanTok),
      clientIdMasked: maskTail(dhanId),
      hasAccessToken: Boolean(dhanTok),
      ...(stored.dhan?.updatedAt ? { updatedAt: stored.dhan.updatedAt } : {}),
    },
    telegram: {
      configured: Boolean(tgTok && tgChat),
      chatIdMasked: maskTail(tgChat),
      ...(stored.telegram?.updatedAt ? { updatedAt: stored.telegram.updatedAt } : {}),
    },
  };
}
