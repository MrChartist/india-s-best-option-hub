/**
 * Colour of a selected choice. Buy is green, Sell is red, Call is blue, Put is purple and Futures is
 * amber everywhere in the app, so a trade can be read by colour alone; any other choice is the app's
 * accent. The classes live in index.css.
 */
const TONES: Record<string, string> = {
  BUY: "choice-buy",
  SELL: "choice-sell",
  CE: "choice-call",
  PE: "choice-put",
  FUT: "choice-fut",
};

export const choiceOn = (value: unknown): string => TONES[String(value)] ?? "bg-primary text-primary-foreground shadow-segment";

/** Same meaning as coloured text, for "Buy 1 lot · 24,650 Call". */
export const choiceInk = (value: unknown): string | undefined => (TONES[String(value)] ? `${TONES[String(value)]}-ink` : undefined);
