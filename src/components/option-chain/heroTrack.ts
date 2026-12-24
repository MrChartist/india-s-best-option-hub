/** Maps prices onto a 0–100% track that holds every finite value given, with a small margin. */
export function trackScale(values: number[]): (v: number) => number {
  const xs = values.filter((v) => Number.isFinite(v) && v > 0);
  const min = Math.min(...xs);
  const max = Math.max(...xs);
  const span = max - min;
  if (!(span > 0)) return () => 50;
  return (v) => 3 + ((Math.min(max, Math.max(min, v)) - min) / span) * 94;
}
