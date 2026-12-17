/**
 * Recharts <ReferenceLine label={<InkCapsuleLabel value="Spot 24,250" />} />: a small ink pill
 * centred on a vertical rule (or at the right end of a horizontal one). The same marker as the
 * option-chain spot pill: ink on paper in light mode, paper on graphite in dark mode.
 *
 * Recharts clones the element and passes `viewBox` (the line's box) at render time.
 */
interface ViewBox {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export interface InkCapsuleLabelProps {
  value: string;
  viewBox?: ViewBox;
  /** "top": centred above a vertical rule (default); "right": at the right end of a horizontal rule. */
  placement?: "top" | "right";
}

const CHAR_W = 6.1; // ~11px Inter tabular digits
const H = 18;

export function InkCapsuleLabel({ value, viewBox, placement = "top" }: InkCapsuleLabelProps) {
  if (!viewBox || !value) return null;
  const w = Math.ceil(value.length * CHAR_W) + 16;
  const vx = viewBox.x ?? 0;
  const vy = viewBox.y ?? 0;
  const cx = placement === "top" ? vx : vx + (viewBox.width ?? 0) - w / 2;
  const cy = placement === "top" ? vy - H / 2 - 2 : vy;
  return (
    <g pointerEvents="none" data-testid="ink-capsule-label">
      <rect x={cx - w / 2} y={cy - H / 2} width={w} height={H} rx={H / 2} fill="hsl(var(--foreground))" />
      <text
        x={cx}
        y={cy}
        dy="0.35em"
        textAnchor="middle"
        fill="hsl(var(--background))"
        fontSize={11}
        fontWeight={550}
        fontFamily="Inter, system-ui, sans-serif"
        style={{ fontFeatureSettings: '"tnum" 1' }}
      >
        {value}
      </text>
    </g>
  );
}
