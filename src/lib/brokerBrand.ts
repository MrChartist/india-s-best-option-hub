/**
 * Brand colour (raw HSL) and logo for each broker tile. Logos are the brokers' own site icons, stored in
 * public/brokers so no request goes to a broker just to draw a list. See NOTICE.md. A new broker without
 * an entry gets a neutral monogram.
 */
const BRAND: Readonly<Record<string, string>> = {
  dhan: "159 59% 42%",
  zerodha: "12 92% 53%",
  angelone: "230 100% 55%",
  upstox: "270 54% 42%",
  fivepaisa: "347 72% 44%",
  fyers: "227 90% 55%",
  aliceblue: "217 62% 46%",
  arrow: "22 83% 49%",
  compositedge: "231 50% 45%",
  definedge: "9 74% 51%",
  firstock: "229 50% 42%",
  flattrade: "214 91% 45%",
  groww: "233 100% 55%",
  hdfcsecurities: "358 74% 50%",
  hdfcsky: "210 78% 42%",
  ibulls: "148 100% 42%",
  iifl: "23 90% 54%",
  iiflcapital: "36 57% 55%",
  indmoney: "220 9% 46%",
  jainamxts: "161 100% 42%",
  kotak: "210 100% 42%",
  motilal: "48 98% 52%",
  mstock: "20 100% 50%",
  nubra: "220 9% 46%",
  paytm: "193 100% 47%",
  pocketful: "257 89% 55%",
  rmoney: "9 87% 54%",
  samco: "202 81% 55%",
  shoonya: "32 69% 48%",
  tradejini: "148 65% 42%",
  tradesmart: "167 100% 42%",
  wisdom: "202 74% 42%",
  zebu: "224 52% 42%",
  anandrathi: "62 60% 34%",
  axisdirect: "336 63% 42%",
  bigul: "233 97% 55%",
  goodwill: "213 73% 42%",
  icicidirect: "5 67% 42%",
  profitmart: "351 86% 53%",
  rupeezy: "220 94% 43%",
  fivepaisaxts: "347 72% 44%",
};

/** Brokers whose only public icon is too small to show sharply: they keep a monogram in their colour. */
const NO_LOGO = new Set(["zebu"]);

export const brokerColor = (id: string): string => BRAND[id] ?? "220 9% 46%";
export const brokerLogo = (id: string): string | null => (BRAND[id] && !NO_LOGO.has(id) ? `${import.meta.env.BASE_URL}brokers/${id}.png` : null);

/** "Zerodha (Kite)" → ["Zerodha", "Kite"]: the product name reads better on its own line. */
export function brokerNameParts(name: string): [name: string, product: string | null] {
  const m = /^(.*?)\s*\((.*)\)$/.exec(name);
  return m ? [m[1], m[2]] : [name, null];
}
