/** The card used for every section below a headline: coloured icon, 16 px title, controls, and a plain body. */
import type { ElementType, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { HelpTip } from "@/components/ui/help-tip";
import type { Tone } from "@/components/ui/icon-tile";
import { cn } from "@/lib/utils";
import { toneInk } from "./Hero";

export interface SectionCardProps {
  title: ReactNode;
  icon?: LucideIcon;
  tone?: Tone;
  /** One line about the data: beside the title on wide screens, behind an info button on phones. */
  about?: string;
  /** Longer explanation, always behind the info button. */
  more?: string;
  /** Badges and small controls at the right of the title. */
  actions?: ReactNode;
  /** A row of controls under the title. */
  controls?: ReactNode;
  children: ReactNode;
  as?: ElementType;
  /** Makes the card a named region and an anchor target. */
  id?: string;
  className?: string;
  bodyClassName?: string;
}

export function SectionCard({ title, icon: Icon, tone = "blue", about, more, actions, controls, children, as: Heading = "h2", id, className, bodyClassName }: SectionCardProps) {
  return (
    <Card role={id ? "region" : undefined} aria-labelledby={id ? `${id}-title` : undefined} className={cn("flex min-w-0 flex-col overflow-hidden rounded-[20px]", className)}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3.5 pt-3.5 sm:px-5 sm:pt-4">
        <div className="min-w-0">
          <div className="flex min-h-6 items-center gap-2">
            {Icon ? <Icon className="h-4 w-4 shrink-0" style={{ color: toneInk(tone) }} aria-hidden="true" /> : null}
            <Heading id={id ? `${id}-title` : undefined} className="min-w-0 text-[16px] font-semibold leading-6 tracking-[-0.01em]">{title}</Heading>
            {about || more ? (
              <span className={cn("inline-flex", !more && "sm:hidden")}>
                <HelpTip label={typeof title === "string" ? `About ${title}` : "About this section"} text={[about, more].filter(Boolean).join(". ")} />
              </span>
            ) : null}
          </div>
          {about ? <p className="text-[13px] leading-5 text-muted-foreground max-sm:hidden">{about}</p> : null}
        </div>
        {actions ? <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {controls ? <div className="flex flex-wrap items-center gap-2 px-3.5 pt-2.5 sm:px-5 sm:pt-3">{controls}</div> : null}
      <div className={cn("flex min-w-0 flex-1 flex-col px-3.5 pb-3.5 pt-3 sm:px-5 sm:pb-5", bodyClassName)}>{children}</div>
    </Card>
  );
}

/** Quiet one-line notice with a coloured icon; no filled background. */
export function Notice({ icon: Icon, tone = "slate", children, role = "note", className }: { icon: LucideIcon; tone?: Tone; children: ReactNode; role?: "note" | "status"; className?: string }) {
  return (
    <p role={role} className={cn("flex items-start gap-2 text-[13px] leading-5 text-muted-foreground", className)}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" style={{ color: toneInk(tone) }} aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/** Text shown where a chart or list has nothing to draw. */
export function Blank({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex min-h-[200px] flex-1 items-center justify-center rounded-[14px] border border-dashed border-border px-6 text-center text-body text-muted-foreground", className)}>{children}</div>;
}

export interface LegendEntry {
  key: string;
  label: ReactNode;
  color: string;
  dash?: string;
  /** Square swatch for bars; a line otherwise. */
  bar?: boolean;
  value?: ReactNode;
}
export function Legend({ items, className, label = "Chart legend" }: { items: LegendEntry[]; className?: string; label?: string }) {
  return (
    <ul aria-label={label} className={cn("flex flex-wrap gap-x-4 gap-y-1 text-[13px] leading-5 text-muted-foreground", className)}>
      {items.map((l) => (
        <li key={l.key} className="flex items-center gap-1.5">
          {l.bar ? (
            <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: l.color }} aria-hidden="true" />
          ) : (
            <svg width="16" height="6" aria-hidden="true">
              <line x1="0" y1="3" x2="16" y2="3" stroke={l.color} strokeWidth="2.5" strokeDasharray={l.dash} />
            </svg>
          )}
          {l.label}
          {l.value !== undefined ? <span className="font-num font-semibold tabular-nums text-foreground">{l.value}</span> : null}
        </li>
      ))}
    </ul>
  );
}
