import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyServerCredsToEnv,
  clearServerCredsSection,
  loadServerCreds,
  saveServerCreds,
  summarizeServerCreds,
} from "./serverCreds.mjs";

const tempDirs = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe("serverCreds persistent store", () => {
  it("persists Upstox, Dhan, and Telegram credentials across reloads without leaking secrets in summary", () => {
    const dir = mkdtempSync(join(tmpdir(), "srv-creds-"));
    tempDirs.push(dir);
    const filePath = join(dir, ".server-creds.json");
    const env = {};

    saveServerCreds(
      {
        upstox: { apiKey: "upx-key-1234", apiSecret: "upx-sec-9999", accessToken: "upx-tok-8888" },
        telegram: { botToken: "123456:AAFakeToken", chatId: "-100998877" },
      },
      filePath,
    );

    const loaded = loadServerCreds(filePath);
    expect(loaded.upstox?.apiKey).toBe("upx-key-1234");
    expect(loaded.upstox?.accessToken).toBe("upx-tok-8888");
    expect(loaded.telegram?.chatId).toBe("-100998877");

    applyServerCredsToEnv(loaded, env);
    expect(env.UPSTOX_API_KEY).toBe("upx-key-1234");
    expect(env.UPSTOX_ACCESS_TOKEN).toBe("upx-tok-8888");
    expect(env.TELEGRAM_CHAT_ID).toBe("-100998877");

    const summary = summarizeServerCreds(env, filePath);
    expect(summary.upstox).toMatchObject({
      configured: true,
      apiKeyMasked: "••••1234",
      hasApiSecret: true,
      hasAccessToken: true,
    });
    expect(summary.telegram).toMatchObject({ configured: true, chatIdMasked: "••••8877" });
    const raw = JSON.stringify(summary);
    expect(raw).not.toContain("upx-tok-8888");
    expect(raw).not.toContain("upx-sec-9999");
    expect(raw).not.toContain("AAFakeToken");

    clearServerCredsSection("upstox", filePath, env);
    expect(env.UPSTOX_ACCESS_TOKEN).toBeUndefined();
    expect(summarizeServerCreds(env, filePath).upstox.configured).toBe(false);
    expect(summarizeServerCreds(env, filePath).telegram.configured).toBe(true);
  });
});
