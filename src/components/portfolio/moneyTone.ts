import type { MoneyTone } from "./MoneyHero";

/** Gain green, loss red, exactly zero quiet. */
export const moneyTone = (n: number): MoneyTone => (n > 0 ? "bullish" : n < 0 ? "bearish" : "muted");
