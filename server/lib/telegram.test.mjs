import { describe, expect, it, vi } from "vitest";
import { sendTelegramMessage, validateTelegramCredentials } from "./telegram.mjs";

const SAMPLE_TOKEN = "123456789:AAHfakeBotToken_1234567890abcd";

describe("telegram helper", () => {
  it("validates Telegram bot tokens and chat IDs", () => {
    expect(validateTelegramCredentials(SAMPLE_TOKEN, "987654321").ok).toBe(true);
    expect(validateTelegramCredentials(SAMPLE_TOKEN, "-1001234567890").ok).toBe(true);
    expect(validateTelegramCredentials(SAMPLE_TOKEN, "@my_nifty_alerts").ok).toBe(true);
    expect(validateTelegramCredentials("bad-token", "987654321").ok).toBe(false);
    expect(validateTelegramCredentials(SAMPLE_TOKEN, "").ok).toBe(false);
  });

  it("sends message via Telegram sendMessage API and surfaces API errors without leaking token", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, result: { message_id: 42 } }),
    });

    const out = await sendTelegramMessage({
      botToken: SAMPLE_TOKEN,
      chatId: "-1001234567890",
      text: "NIFTY 26000 PE BUY 1L SENT",
      fetchImpl: fetchMock,
    });
    expect(out).toEqual({ ok: true, messageId: 42 });
    expect(fetchMock).toHaveBeenCalledWith(
      `https://api.telegram.org/bot${SAMPLE_TOKEN}/sendMessage`,
      expect.objectContaining({ method: "POST" }),
    );

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({ ok: false, description: "Bad Request: chat not found" }),
    });
    await expect(
      sendTelegramMessage({
        botToken: SAMPLE_TOKEN,
        chatId: "12345",
        text: "Test",
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow("Bad Request: chat not found");
  });
});
