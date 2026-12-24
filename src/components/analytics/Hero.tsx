/**
 * The headline card shared by the analytics pages (volatility, gamma, flow, participants, futures):
 * one very large number, a visual that answers the page's question, and a row of outlined stat
 * tiles with coloured labels. The card itself is plain; only labels, numbers and marks have colour.
 */
import type { CSSProperties, ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Tone } from "@/components/ui/icon-tile";
import { cn } from "@/lib/utils";

export interface HeroProps {
  /** Accessible name of the card. */
  name: string;
  /** Small line above the number: what it is. */
  label: ReactNode;
  /** The key number. */
  value: ReactNode;
  valueClassName?: string;
  /** Beside the number: change, reading or badge. */
  aside?: ReactNode;
  /** Always put `aside` on its own line, so a dash that turns into a long number cannot push the page down. */
  asideBelow?: boolean;
  /** Top right: one small control. */
  action?: ReactNode;
  /** The picture that answers the question. */
  visual?: ReactNode;
  /** Stat tiles and anything below. */
  children?: ReactNode;
  busy?: boolean;
  className?: string;
}

export function Hero({ name, label, value, valueClassName, aside, asideBelow, action, visual, children, busy, className }: HeroProps) {
  return (
    <section aria-label={name} aria-busy={busy || undefined} className={cn("rounded-[20px] border border-border bg-card p-3.5 sm:px-5 sm:py-4", className)}>
      <div className={cn("grid gap-3", visual && "lg:grid-cols-[minmax(230px,auto)_minmax(0,1fr)] lg:items-center lg:gap-10")}>
        <div className="min-w-0">
          <div className="flex min-h-6 items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-[13px] font-semibold text-foreground/85">{label}</div>
            {action ? <div className="shrink-0">{action}</div> : null}
          </div>
          <div className="flex flex-wrap items-baseline gap-x-3 lg:block">
            <p className={cn("font-num text-[34px] font-semibold leading-[42px] tracking-[-0.03em] tabular-nums lg:text-[46px] lg:leading-[54px]", valueClassName)}>{value}</p>
            {aside ? <div className={cn("min-h-5 text-[14px] font-semibold leading-5", asideBelow && "basis-full")}>{aside}</div> : null}
          </div>
        </div>
        {visual ? <div className="min-w-0">{visual}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function HeroStats({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mt-3 grid grid-cols-2 gap-1.5 min-[360px]:grid-cols-4 sm:gap-2.5", className)}>{children}</div>;
}

/** Outlined tile: coloured label, bold value, quiet detail (on wider screens). The hint explains it on hover, focus or tap. */
export function HeroStat({
  tone,
  label,
  value,
  sub,
  hint,
  valueClassName,
  className,
}: {
  tone: Tone;
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  hint: string;
  valueClassName?: string;
  className?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild openOnTap>
        <div
          tabIndex={0}
          className={cn("min-w-0 rounded-[14px] border border-border px-2 py-2 transition-colors duration-fast hover:border-foreground/25 focus-visible:shadow-focus focus-visible:outline-none sm:px-3.5 sm:py-2.5", className)}
          style={{ "--stat-ink": `var(--tone-${tone}-ink)` } as CSSProperties}
        >
          <p className="truncate text-[12px] font-medium leading-4 text-[hsl(var(--stat-ink))]">{label}</p>
          <p className={cn("truncate font-num text-[15px] font-semibold leading-6 tracking-[-0.02em] tabular-nums sm:text-[19px] sm:leading-7", valueClassName)}>{value}</p>
          {sub ? <p className="truncate text-[12px] leading-4 tabular-nums text-muted-foreground max-sm:hidden">{sub}</p> : null}
        </div>
      </TooltipTrigger>
      <TooltipContent className="max-w-[260px]">
        {hint}
        {sub ? <span className="mt-1 block text-muted-foreground sm:hidden">{sub}</span> : null}
      </TooltipContent>
    </Tooltip>
  );
}

export interface TrackMark {
  key: string;
  at: number;
  /** CSS colour. */
  color: string;
  shape: "tick" | "bead" | "diamond";
}
export interface TrackSpan {
  key: string;
  from: number;
  to: number;
  /** CSS background: a colour or a gradient. */
  fill: string;
}

/** A horizontal scale with coloured spans and marks. Positions are clamped inside the bar; the text sits in `ends`. */
export function Track({ min, max, spans = [], marks, label, ends }: { min: number; max: number; spans?: TrackSpan[]; marks: TrackMark[]; label: string; ends?: ReactNode }) {
  const span = max - min;
  const at = (v: number) => (span > 0 ? Math.min(98.5, Math.max(1.5, ((v - min) / span) * 100)) : 50);
  const edge = (v: number) => (span > 0 ? Math.min(100, Math.max(0, ((v - min) / span) * 100)) : 0);
  return (
    <div>
      <div role="img" aria-label={label} className="relative h-9">
        <span className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-pill bg-foreground/10" />
        {spans
          .filter((s) => Number.isFinite(s.from) && Number.isFinite(s.to))
          .map((s) => {
            const a = edge(Math.min(s.from, s.to));
            const b = edge(Math.max(s.from, s.to));
            return <span key={s.key} className="absolute top-1/2 h-2 -translate-y-1/2 rounded-pill" style={{ left: `${a}%`, width: `${b - a}%`, background: s.fill }} />;
          })}
        {marks
          .filter((m) => Number.isFinite(m.at))
          .map((m) =>
            m.shape === "bead" ? (
              <span key={m.key} className="absolute top-1/2 h-[18px] w-[18px] -translate-x-1/2 -translate-y-1/2 rounded-full border-[5px] bg-card shadow-[0_0_0_3px_hsl(var(--card))]" style={{ left: `${at(m.at)}%`, borderColor: m.color }} />
            ) : (
              <span
                key={m.key}
                className={cn(
                  "absolute top-1/2 -translate-x-1/2 -translate-y-1/2",
                  m.shape === "diamond" ? "h-3 w-3 rotate-45 rounded-[3px] shadow-[0_0_0_2.5px_hsl(var(--card))]" : "h-6 w-[3px] rounded-pill",
                )}
                style={{ left: `${at(m.at)}%`, background: m.color }}
              />
            ),
          )}
      </div>
      {ends}
    </div>
  );
}

/** One label under a track: a small coloured name over its value. */
export function TrackEnd({ name, value, ink, align = "left" }: { name: ReactNode; value: ReactNode; ink?: string; align?: "left" | "center" | "right" }) {
  return (
    <div className={cn("min-w-0", align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left")}>
      <p className={cn("whitespace-nowrap text-[11px] font-semibold uppercase leading-4 tracking-[0.05em]", !ink && "text-muted-foreground")} style={ink ? { color: ink } : undefined}>
        {name}
      </p>
      <p className="whitespace-nowrap font-num text-[15px] font-semibold leading-6 tabular-nums sm:text-[17px]">{value}</p>
    </div>
  );
}

export interface TrackLabel {
  key: string;
  name: string;
  value: ReactNode;
  at: number;
  ink?: string;
}
/** Labels under a track in price order: the outer two at the ends, the middle one under its mark (kept clear of the ends). */
export function TrackLabels({ min, max, items }: { min: number; max: number; items: TrackLabel[] }) {
  const sorted = [...items].sort((a, b) => a.at - b.at);
  const mid = sorted.length === 3 ? sorted[1] : null;
  const pos = mid && max > min ? ((mid.at - min) / (max - min)) * 100 : 50;
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  return (
    <div className="relative flex items-start justify-between gap-3">
      <TrackEnd name={first.name} value={first.value} ink={first.ink} />
      {mid ? (
        <div className="absolute top-0 -translate-x-1/2" style={{ left: `clamp(92px, ${pos}%, calc(100% - 92px))` }}>
          <TrackEnd name={mid.name} value={mid.value} ink={mid.ink} align="center" />
        </div>
      ) : null}
      {sorted.length > 1 ? <TrackEnd name={last.name} value={last.value} ink={last.ink} align="right" /> : null}
    </div>
  );
}

export const toneInk = (t: Tone) => `hsl(var(--tone-${t}-ink))`;
