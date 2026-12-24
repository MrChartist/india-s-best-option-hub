/**
 * Small shared pieces for the OI, max pain and PCR screens: expiry picker, the education note,
 * stat tiles, card headers, empty states and number formatting.
 */
import { useContext, useRef, type KeyboardEvent, type ReactNode } from "react";
import { useAppSample } from "@/lib/marketData/useAppSample";
import { FlaskConical, History, Info } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { CardHeader, CardTitle } from "@/components/ui/card";
import { HelpTip } from "@/components/ui/help-tip";
import { choiceOn } from "@/lib/choiceTone";
import { cn } from "@/lib/utils";
import { dteLabel, formatDateIST } from "@/lib/options";
import { FADE_ROW } from "./kit";
import { PageSampleContext } from "./pageSample";

export interface ExpiryOption {
  value: string;
  label?: string;
}

/**
 * Expiry picker: outlined capsules, the chosen one filled. Arrow keys move between expiries; Enter/Space selects.
 * Labels show the date and days to expiry.
 */
export function ExpiryPills({
  expiries,
  value,
  onChange,
  max = 8,
  className,
  label = "Expiry",
}: {
  expiries: ExpiryOption[];
  value: string;
  onChange: (v: string) => void;
  max?: number;
  className?: string;
  label?: string;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const list = expiries.slice(0, max);
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const n = list.length;
    const next = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + n) % n;
    refs.current[next]?.focus();
    onChange(list[next].value);
  };
  if (list.length === 0) return null;
  return (
    <div role="radiogroup" aria-label={label} className={cn("-my-1 flex min-w-0 max-w-full items-center gap-1.5 py-1", FADE_ROW, className)}>
      {list.map((e, i) => {
        const active = e.value === value;
        return (
          <button
            key={e.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active || (!list.some((x) => x.value === value) && i === 0) ? 0 : -1}
            onClick={() => onChange(e.value)}
            onKeyDown={(ev) => onKey(ev, i)}
            className={cn(
              "flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-pill border px-3 text-[13px] font-medium transition-[background-color,border-color,color] duration-fast focus-visible:shadow-focus focus-visible:outline-none [@media(pointer:coarse)]:h-11",
              active ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground hover:border-foreground/30 hover:bg-foreground/[0.03]",
            )}
          >
            <span className="font-num">{shortDate(e.value) || e.label}</span>
            <span className={cn("text-[11px] font-normal tabular-nums", active ? "text-primary-foreground" : "text-muted-foreground")}>{shortDte(e.value)}</span>
          </button>
        );
      })}
    </div>
  );
}

/** "29 Dec": the year only adds width; it stays when the expiry is more than 11 months away. */
function shortDate(iso: string): string {
  const s = formatDateIST(iso);
  const far = Date.parse(iso) - Date.now() > 335 * 86_400_000;
  return far ? s : s.replace(/ \d{4}$/, "");
}

function shortDte(iso: string): string {
  const s = dteLabel(iso);
  if (!s || s === "—") return "";
  return s.startsWith("Expiry today") ? "today" : s.replace(/ days?$/, "d");
}

/** Card header: icon, title, an ⓘ holding the longer explanation, and a right-hand slot. `note` is for text that must stay in view. */
export function ModuleHeader({ icon, title, hint, note, right }: { icon?: ReactNode; title: ReactNode; hint?: ReactNode; note?: ReactNode; right?: ReactNode }) {
  return (
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-x-3 gap-y-2 space-y-0 px-4 pb-1 pt-3.5">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <CardTitle className="flex items-center gap-2 [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0">
            {icon}
            <span>{title}</span>
          </CardTitle>
          {hint ? <HelpTip text={hint} label={typeof title === "string" ? `About ${title}` : "About this section"} /> : null}
        </div>
        {note ? <p className="mt-0.5 text-body-sm text-muted-foreground">{note}</p> : null}
      </div>
      {right ? <div className="flex flex-wrap items-center gap-2">{right}</div> : null}
    </CardHeader>
  );
}

/** Small outlined metric tile. */
export function StatTile({
  label,
  value,
  sub,
  valueClass,
  title,
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  valueClass?: string;
  title?: string;
}) {
  return (
    <div className="min-w-0 rounded-[14px] border border-border px-3 py-2" title={title}>
      {/* Touch: the label box grows (negative margins keep the layout) so a help icon's 44px hit area is not clipped by truncate. */}
      <div className="truncate text-body-sm font-medium text-muted-foreground [@media(pointer:coarse)]:-my-3 [@media(pointer:coarse)]:py-3">{label}</div>
      <p className={cn("mt-0.5 truncate font-num text-[17px] font-semibold leading-6 tabular-nums", valueClass)}>{value}</p>
      {sub ? <p className="truncate text-body-sm text-muted-foreground">{sub}</p> : null}
    </div>
  );
}

/** Centred empty or info state inside a card. */
export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 py-6 text-center" role="status">
      <div className="flex h-10 w-10 items-center justify-center rounded-full border border-border text-muted-foreground">{icon ?? <Info className="h-5 w-5" />}</div>
      <p className="text-headline text-foreground">{title}</p>
      {children ? <div className="max-w-md text-body-sm text-muted-foreground">{children}</div> : null}
      {action}
    </div>
  );
}

/** Segmented control built from buttons (accessible as a radio group). */
export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  label,
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex h-7 items-center gap-px rounded-pill bg-segment-track p-0.5 [@media(pointer:coarse)]:h-11">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          className={cn(
            "inline-flex h-full items-center justify-center rounded-segment px-2.5 text-body-sm font-medium [@media(pointer:coarse)]:min-w-10 transition-[background-color,color,box-shadow] duration-base ease-spring focus-visible:shadow-focus focus-visible:outline-none",
            o.value === value ? choiceOn(o.value) : "text-foreground/80 hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Source label for intraday charts: a recorded session or the labelled sample day. */
export function SessionBadge({ source, count }: { source: "recorded" | "sample"; count: number }) {
  const pageSample = useContext(PageSampleContext);
  const appSample = useAppSample();
  if (source === "sample" && (pageSample || appSample)) return null;
  return source === "sample" ? (
    <Badge variant="warning" title="No recorded session in this browser yet. This is a deterministic sample day built from the sample chain, not market data.">
      <FlaskConical aria-hidden="true" />
      Sample session
    </Badge>
  ) : (
    <Badge variant="info" title="Snapshots recorded by this browser or the local proxy recorder">
      <History aria-hidden="true" />
      Recorded · {count} snapshots
    </Badge>
  );
}

/** The one place a chart states its units (axis ticks stay unit-free). */
export function ChartCaption({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("text-body-sm text-muted-foreground", className)}>{children}</p>;
}
