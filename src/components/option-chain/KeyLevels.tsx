/**
 * "Key levels" UI pieces shared by the price chart and its no-candles fallback: capsule labels,
 * the group toggle chips, the one-line explainer and the price ladder drawn when there are no
 * candles. Layout maths lives in "@/lib/levels" (pure, unit tested).
 */
import { useMemo } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { rangePillGroupClass, rangePillClass } from "@/lib/chartTheme";
import { cn } from "@/lib/utils";
import {
  CAPSULE_H,
  CAPSULE_PITCH,
  KEY_LEVEL_GROUPS,
  formatLevel as fmtLevel,
  placeLabels,
  type KeyLevel,
  type PlacedLabel,
  type KeyLevelGroup,
  type KeyLevelTone,
  type KeyLevelToggles,
} from "@/lib/levels";


const CAPSULE_TONE: Record<KeyLevelTone, string> = {
  ink: "bg-foreground text-background",
  muted: "border border-border bg-card text-muted-foreground",
  // Opaque card with a faint tint, so the line never shows through the label.
  bull: "border border-bullish/35 bg-card text-bullish shadow-[inset_0_0_0_999px_hsl(var(--bullish)/0.07)]",
  bear: "border border-bearish/35 bg-card text-bearish shadow-[inset_0_0_0_999px_hsl(var(--bearish)/0.07)]",
};

/** Ladder line colour per tone (the chart uses the same tokens through resolveTokenColor). */
const LINE_TONE: Record<KeyLevelTone, string> = {
  ink: "border-foreground/70",
  muted: "border-muted-foreground/45",
  bull: "border-bullish/55",
  bear: "border-bearish/55",
};

const LINE_STROKE = { solid: "border-solid", dashed: "border-dashed", dotted: "border-dotted" } as const;


export function LevelCapsule({ level, className, style }: { level: KeyLevel; className?: string; style?: React.CSSProperties }) {
  return (
    <span
      title={`${level.name}: ${fmtLevel(level.price)}`}
      data-level={level.id}
      style={style}
      className={cn(
        "pointer-events-auto inline-flex h-[18px] items-center gap-1 whitespace-nowrap rounded-pill px-1.5 font-num text-[10px] font-[550] leading-none tabular-nums",
        CAPSULE_TONE[level.tone],
        className,
      )}
    >
      <span className="tracking-[0.02em]">{level.short}</span>
      <span className={level.tone === "ink" ? "" : "text-foreground/80"}>{fmtLevel(level.price)}</span>
    </span>
  );
}

/** Capsules pinned to the right edge of a chart pane. `right` is the price axis width. */
export function LevelLabelLayer({ labels, right }: { labels: PlacedLabel<KeyLevel>[]; right: number }) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 z-[3]" style={{ right: right + 6 }}>
      {labels.map((l) => (
        <div key={l.level.id} className="absolute right-0 flex h-[18px] -translate-y-1/2 items-center" style={{ top: l.y }}>
          {/* A short leader shows the true line when the capsule moved a little. Capsules keep price
              order, so far-moved ones need no leader (a bundle of long leaders reads worse). */}
          {Math.abs(l.y - l.lineY) > 3 && Math.abs(l.y - l.lineY) <= 2 * CAPSULE_PITCH && (
            <svg width="1" height={CAPSULE_H} className="absolute left-0 top-0 overflow-visible">
              <path d={`M-14 ${l.lineY - l.y + CAPSULE_H / 2} L-7 ${l.lineY - l.y + CAPSULE_H / 2} L-1 ${CAPSULE_H / 2}`} className="stroke-muted-foreground/40" fill="none" strokeWidth="1" />
            </svg>
          )}
          <LevelCapsule level={l.level} />
        </div>
      ))}
    </div>
  );
}

/** Capsule chips that switch level groups on and off. Groups with no level are disabled. */
export function KeyLevelChips({
  toggles,
  onChange,
  available,
  unavailableReason,
}: {
  toggles: KeyLevelToggles;
  onChange: (t: KeyLevelToggles) => void;
  available: ReadonlySet<KeyLevelGroup>;
  unavailableReason?: Partial<Record<KeyLevelGroup, string>>;
}) {
  const value = KEY_LEVEL_GROUPS.filter((g) => toggles[g.id] && available.has(g.id)).map((g) => g.id);
  return (
    <ToggleGroup
      type="multiple"
      value={value}
      onValueChange={(v) => {
        const on = new Set(v);
        const next = { ...toggles };
        // Unavailable groups keep their saved state: they come back once the data does.
        for (const g of KEY_LEVEL_GROUPS) if (available.has(g.id)) next[g.id] = on.has(g.id);
        onChange(next);
      }}
      className={rangePillGroupClass}
      aria-label="Key levels to show"
    >
      {KEY_LEVEL_GROUPS.map((g) => {
        const has = available.has(g.id);
        return (
          <ToggleGroupItem
            key={g.id}
            value={g.id}
            disabled={!has}
            title={has ? g.title : unavailableReason?.[g.id] ?? `${g.label}: not available for this chain`}
            className={cn(rangePillClass, "h-7 min-w-0 px-2.5 text-[11px] disabled:opacity-40")}
          >
            {g.label}
          </ToggleGroupItem>
        );
      })}
    </ToggleGroup>
  );
}

/**
 * Price ladder for when there are no candles: the same levels top to bottom by price. Spacing
 * follows price, but crowded levels are spread to one capsule pitch apart (so line and capsule
 * always coincide); the left column gives each level's exact distance from spot.
 */
export function KeyLevelLadder({ levels, height, spot }: { levels: KeyLevel[]; height: number; spot?: number }) {
  const pad = 14;
  const layout = useMemo(() => {
    if (levels.length === 0) return null;
    const prices = levels.map((l) => l.price);
    let lo = Math.min(...prices);
    let hi = Math.max(...prices);
    if (hi - lo < hi * 1e-4) {
      lo -= hi * 0.005;
      hi += hi * 0.005;
    }
    // Tall enough for every capsule.
    const h = Math.max(height, levels.length * CAPSULE_PITCH + 2 * pad);
    const inner = h - 2 * pad;
    const want = levels.map((l) => ({ level: l, lineY: pad + ((hi - l.price) / (hi - lo)) * inner }));
    const placed = placeLabels(want, h).map((p) => ({ ...p, lineY: p.y }));
    const yOf = (id: string) => placed.find((p) => p.level.id === id)?.y;
    const up = yOf("emUpper");
    const dn = yOf("emLower");
    const band = up !== undefined && dn !== undefined ? { top: up, bottom: dn } : null;
    return { placed, band, h };
  }, [levels, height]);

  if (!layout) return null;
  return (
    <div className="relative w-full overflow-hidden rounded-lg" style={{ height: layout.h }} role="img" aria-label={`Key levels: ${levels.map((l) => `${l.short} ${fmtLevel(l.price)}`).join(", ")}`}>
      {layout.band && (
        <div aria-hidden="true" className="absolute inset-x-0 bg-foreground/[0.035]" style={{ top: layout.band.top, height: Math.max(1, layout.band.bottom - layout.band.top) }} />
      )}
      {layout.placed.map(({ level, y }) => (
        <div
          key={`line-${level.id}`}
          aria-hidden="true"
          className={cn("absolute left-16 right-2 border-t", LINE_TONE[level.tone], LINE_STROKE[level.stroke], level.tone === "ink" && "border-t-[1.5px]")}
          style={{ top: y }}
        />
      ))}
      <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-14">
        {layout.placed.map(({ level, y }) =>
          spot && spot > 0 ? (
            <span
              key={`d-${level.id}`}
              className={cn("absolute right-0 -translate-y-1/2 font-num text-[10px] tabular-nums", level.id === "spot" ? "font-[550] text-foreground" : "text-muted-foreground")}
              style={{ top: y }}
            >
              {level.id === "spot" ? "Spot" : `${level.price >= spot ? "+" : "−"}${(Math.abs(level.price / spot - 1) * 100).toFixed(2)}%`}
            </span>
          ) : null,
        )}
      </div>
      <LevelLabelLayer labels={layout.placed} right={0} />
    </div>
  );
}
