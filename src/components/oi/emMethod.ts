/** How an expected move was worked out, as a short tag. */
export function emMethodTag(source: "iv" | "straddle"): string {
  return source === "iv" ? "IV 1σ" : "Straddle ×0.85";
}
