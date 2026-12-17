import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../api/proxyClient", () => ({
  PROXY_BASE: "http://proxy.test",
  SAMPLE_DATA_MODE: false,
  dhanHeaders: () => ({}),
}));

import { DhanProxyError, TRADING_LOCKED_MESSAGE, postDhanEndpoint, tradeErrorMessage } from "../dhanProxyClient";
import { placeOrder } from "../dhanOrderApi";
import type { LiveArmToken } from "../liveArm";

function reply(status: number, body: unknown) {
  return vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
}

const LOCKED = { status: "error", code: "TRADING_LOCKED", message: "Trading is locked (locked-by-user). New orders are blocked; exits (F6 / F7) still work." };

afterEach(() => vi.unstubAllGlobals());

async function failure(p: Promise<unknown>): Promise<DhanProxyError> {
  try {
    await p;
  } catch (e) {
    return e as DhanProxyError;
  }
  throw new Error("expected the call to fail");
}

describe("TRADING_LOCKED error mapping", () => {
  it("maps the code to the plain message and keeps others verbatim", () => {
    expect(tradeErrorMessage("TRADING_LOCKED", "x")).toBe(TRADING_LOCKED_MESSAGE);
    expect(tradeErrorMessage("RISK_ARM_REJECTED", "broker said no")).toBe("broker said no");
    expect(tradeErrorMessage(null, "fallback")).toBe("fallback");
  });

  it("surfaces the lock message from a 422 on basket-deploy", async () => {
    vi.stubGlobal("fetch", reply(422, LOCKED));
    const err = await failure(postDhanEndpoint("basket-deploy", {}));
    expect(err).toBeInstanceOf(DhanProxyError);
    expect(err.code).toBe("TRADING_LOCKED");
    expect(err.status).toBe(422);
    expect(err.message).toBe("Trading is locked. New orders are blocked; exits still work.");
  });

  it("surfaces the lock message from a 422 on place-order", async () => {
    vi.stubGlobal("fetch", reply(422, LOCKED));
    const token = { sessionId: "s" } as unknown as LiveArmToken;
    const err = await failure(placeOrder({ transactionType: "BUY", orderType: "MARKET", securityId: "1", lots: 1, price: 0 }, token));
    expect(err.message).toBe(TRADING_LOCKED_MESSAGE);
    expect(err.code).toBe("TRADING_LOCKED");
  });

  it("keeps other proxy errors verbatim", async () => {
    vi.stubGlobal("fetch", reply(422, { code: "BASKET_INVALID", message: "basket.legs must hold 1-20 legs" }));
    const err = await failure(postDhanEndpoint("basket-deploy", {}));
    expect(err.message).toBe("basket.legs must hold 1-20 legs");
  });
});
