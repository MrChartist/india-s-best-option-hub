import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error -- plain ESM modules without type declarations
import { handleTradeEndpoint } from "../../proxy-server.mjs";
// @ts-expect-error -- plain ESM modules without type declarations
import { LOCK_STATES, resetLockFilePathForTests, setLockFilePathForTests, setLockState } from "../../server/lib/tradingLockState.mjs";

// The lock check runs before any broker call, so fake keys never leave this process.
const FAKE = { clientId: "1000000001", accessToken: "fake.not-a-real-token" };
let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "lock-"));
  setLockFilePathForTests(join(dir, "trading-lock.json"));
});
afterEach(() => {
  resetLockFilePathForTests();
  rmSync(dir, { recursive: true, force: true });
});

async function codeOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? "THREW";
  }
}

describe("trading lock enforcement", () => {
  it.each([LOCK_STATES.LOCKED_BY_USER, LOCK_STATES.LOCKED_BY_MTM_LOSS, LOCK_STATES.LOCKED_BY_DAILY_LOSS_LIMIT])("blocks new orders and baskets while %s", async (state) => {
    setLockState(state);
    const params = new URLSearchParams();
    expect(await codeOf(handleTradeEndpoint("place-order", params, FAKE, { liveArmed: true }))).toBe("TRADING_LOCKED");
    expect(await codeOf(handleTradeEndpoint("basket-deploy", params, FAKE, { basket: { legs: [{}] } }))).toBe("TRADING_LOCKED");
  });

  it("blocks new orders when the lock record is corrupt (engine fault)", async () => {
    writeFileSync(join(dir, "trading-lock.json"), "{not json", "utf-8");
    expect(await codeOf(handleTradeEndpoint("place-order", new URLSearchParams(), FAKE, {}))).toBe("TRADING_LOCKED");
  });

  it("refuses to clear an engine-fault lock with a plain unlock", async () => {
    writeFileSync(join(dir, "trading-lock.json"), "{not json", "utf-8");
    expect(await codeOf(handleTradeEndpoint("panic-set-lock", new URLSearchParams(), FAKE, { state: LOCK_STATES.UNLOCKED }))).toBe("UNLOCK_REJECTED");
  });

  it("does not block when unlocked (the order then fails later for its own reasons, not the lock)", async () => {
    setLockState(LOCK_STATES.UNLOCKED);
    // liveArmed is missing, so the order guard refuses it with NOT_ARMED before any network call.
    expect(await codeOf(handleTradeEndpoint("place-order", new URLSearchParams(), FAKE, { exchangeSegment: "NSE_FNO", securityId: "1", transactionType: "BUY", lots: 1, orderType: "MARKET" }))).not.toBe("TRADING_LOCKED");
  });
});
