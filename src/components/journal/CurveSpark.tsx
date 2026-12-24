import { useMemo } from "react";

/** The running net P&L as one bold line over its zero line; the dashed line is the same before charges. */
export function CurveSpark({ data }: { data: ReadonlyArray<{ cum: number; grossCum: number }> }) {
  const paths = useMemo(() => {
    if (data.length < 2) return null;
    const W = 600;
    const H = 120;
    const all = data.flatMap((d) => [d.cum, d.grossCum]);
    const lo = Math.min(0, ...all);
    const hi = Math.max(0, ...all);
    const span = hi - lo || 1;
    const x = (i: number) => (i / (data.length - 1)) * W;
    const y = (v: number) => 4 + (1 - (v - lo) / span) * (H - 8);
    const line = (key: "cum" | "grossCum") => data.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(d[key]).toFixed(1)}`).join("");
    return { net: line("cum"), gross: line("grossCum"), zero: y(0) };
  }, [data]);
  if (!paths) return null;
  const up = data[data.length - 1].cum >= 0;
  return (
    <figure className="m-0" aria-hidden="true">
      <svg viewBox="0 0 600 120" preserveAspectRatio="none" className="block h-[88px] w-full sm:h-[120px]">
        <line x1="0" x2="600" y1={paths.zero} y2={paths.zero} stroke="hsl(var(--border))" vectorEffect="non-scaling-stroke" />
        <path d={paths.gross} fill="none" stroke="hsl(var(--muted-foreground))" strokeWidth="1.25" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
        <path d={paths.net} fill="none" stroke={`hsl(var(--${up ? "bullish" : "bearish"}))`} strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption className="mt-1 flex gap-4 text-[12px] text-muted-foreground">
        <span>— after charges</span>
        <span>- - before charges</span>
      </figcaption>
    </figure>
  );
}
