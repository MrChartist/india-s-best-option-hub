import type { ReactNode } from "react";
import { HelpTip } from "@/components/ui/help-tip";
import { cn } from "@/lib/utils";

export type MoneyTone = "bullish" | "bearish" | "warning" | "muted";

const TONE: Record<MoneyTone, string> = { bullish: "text-bullish", bearish: "text-bearish", warning: "text-warning", muted: "text-muted-foreground" };


export interface HeroStat {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: MoneyTone;
  help?: ReactNode;
}

/**
 * The headline of a money page: one very large figure that answers "how am I doing", a visual beside
 * it, and the supporting figures underneath, divided by hairlines on the plain card.
 */
export function MoneyHero({
  label,
  value,
  tone,
  sub,
  help,
  stats,
  visual,
  children,
}: {
  label: string;
  value: ReactNode;
  tone?: MoneyTone;
  sub?: ReactNode;
  help?: ReactNode;
  stats: HeroStat[];
  visual?: ReactNode;
  /** Actions or a meter, under the headline. */
  children?: ReactNode;
}) {
  return (
    <section aria-label={label} className="overflow-hidden rounded-card border bg-card">
      <div className={cn("grid gap-x-8 gap-y-3 px-4 pb-4 pt-3.5 sm:px-5", visual ? "lg:grid-cols-[minmax(260px,auto)_minmax(0,1fr)] lg:items-center" : "")}>
        <div className="min-w-0">
          <div className="flex items-center gap-1 text-[13px] font-medium text-muted-foreground">
            {label}
            {help ? <HelpTip text={help} label={`About ${label}`} /> : null}
          </div>
          <p className={cn("mt-0.5 font-num text-[36px] font-semibold leading-[42px] tracking-[-0.025em] tabular-nums sm:text-[44px] sm:leading-[52px]", tone && tone !== "muted" ? TONE[tone] : "text-foreground")}>{value}</p>
          {sub ? <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground">{sub}</div> : null}
          {children ? <div className="mt-3">{children}</div> : null}
        </div>
        {visual ? <div className="min-w-0">{visual}</div> : null}
      </div>
      <dl className={cn("grid grid-cols-2 border-t sm:grid-cols-4 [&>*]:border-b [&>*]:border-r", "-mb-px")}>
        {stats.map((s) => (
          <div key={s.label} className="-mr-px min-w-0 px-4 py-2.5 sm:px-5 [@media(pointer:coarse)]:pt-3.5">
            <dt className="flex items-center gap-1 text-[12px] font-medium text-muted-foreground">
              <span className="truncate">{s.label}</span>
              {s.help ? <HelpTip text={s.help} label={`About ${s.label}`} /> : null}
            </dt>
            <dd className="m-0">
              <span className={cn("block truncate font-num text-[19px] font-semibold leading-6 tabular-nums", s.tone ? TONE[s.tone] : "text-foreground")}>{s.value}</span>
              {s.sub ? <span className="block truncate text-[12px] text-muted-foreground">{s.sub}</span> : null}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
