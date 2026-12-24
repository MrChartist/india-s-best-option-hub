import { SYMBOL_CATEGORIES } from "@/components/option-chain/symbols";

export interface SymbolGroup {
  label: string;
  symbols: readonly string[];
}

const isIndexGroup = (label: string) => label.endsWith("indices");

/** Every F&O symbol: all indices together, then stocks by sector. */
export const SYMBOL_GROUPS: readonly SymbolGroup[] = [
  { label: "Indices", symbols: SYMBOL_CATEGORIES.filter((c) => isIndexGroup(c.label)).flatMap((c) => c.symbols.map((s) => s.value)) },
  ...SYMBOL_CATEGORIES.filter((c) => !isIndexGroup(c.label)).map((c) => ({ label: c.label, symbols: c.symbols.map((s) => s.value) })),
];

const INDEX_SET = new Set(SYMBOL_GROUPS[0].symbols);

/** Split a flat list into indices and stocks. */
export function groupSymbols(symbols: readonly string[]): SymbolGroup[] {
  return [
    { label: "Indices", symbols: symbols.filter((s) => INDEX_SET.has(s)) },
    { label: "Stocks", symbols: symbols.filter((s) => !INDEX_SET.has(s)) },
  ];
}

/** What people type when the ticker is not the company's everyday name. */
const NAMES: Record<string, string> = {
  AXISBANK: "axis bank", BAJFINANCE: "bajaj finance", BAJAJFINSV: "bajaj finserv", BANKBARODA: "bank of baroda", BHARTIARTL: "bharti airtel", BPCL: "bharat petroleum",
  CANBK: "canara bank", DRREDDY: "dr reddys", ETERNAL: "zomato", HAL: "hindustan aeronautics", HEROMOTOCO: "hero motocorp", HINDUNILVR: "hindustan unilever hul",
  INDIGO: "interglobe aviation", INFY: "infosys", IOC: "indian oil", JIOFIN: "jio financial", KOTAKBANK: "kotak mahindra bank", LT: "larsen toubro l&t",
  LTIM: "ltimindtree mindtree", "M&M": "mahindra", MARUTI: "maruti suzuki", NESTLEIND: "nestle india", PAYTM: "one97", PNB: "punjab national bank",
  RELIANCE: "reliance industries ril", SBIN: "state bank of india sbi", SUNPHARMA: "sun pharma", TCS: "tata consultancy", TMPV: "tata motors", ULTRACEMCO: "ultratech cement",
};

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** cmdk filter: exact ticker first, then "starts with", then "contains", then the company name. 0 hides the row. */
export function symbolRank(value: string, search: string, keywords: string[] = []): number {
  const q = squash(search);
  if (!q) return 1;
  const texts = [value, ...keywords].map(squash);
  if (texts.includes(q)) return 1;
  if (texts.some((t) => t.startsWith(q))) return 0.8;
  if (texts.some((t) => t.includes(q))) return 0.5;
  return squash(NAMES[value.toUpperCase()] ?? "").includes(q) ? 0.4 : 0;
}
