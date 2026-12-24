import type { ComponentType, ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { IconTile, type Tone } from "@/components/ui/icon-tile";

export interface StartAction {
  icon: ComponentType<{ className?: string }>;
  tone: Tone;
  title: string;
  text: string;
  to?: string;
  onClick?: () => void;
}

const ROW =
  "group flex min-h-[72px] w-full items-center gap-3 rounded-card border bg-card px-3.5 py-3 text-left transition-[border-color,transform] duration-fast hover:border-foreground/30 active:scale-[0.99] focus-visible:shadow-focus focus-visible:outline-none";

/** An empty page that shows the way in: what the page is for, then the few things that fill it. */
export function StartHere({ icon, tone, title, children, actions }: { icon: ComponentType<{ className?: string }>; tone: Tone; title: string; children: ReactNode; actions: StartAction[] }) {
  return (
    <section aria-label={title} className="mx-auto w-full max-w-3xl pb-2 pt-4 sm:pt-10">
      <div className="mb-5 flex flex-col items-center text-center">
        <IconTile icon={icon} tone={tone} className="mb-3 !h-14 !w-14 !rounded-[16px] [&_svg]:!size-7" />
        <h2 className="font-display text-[22px] font-semibold leading-7 tracking-[-0.015em]">{title}</h2>
        <div className="mt-1.5 max-w-md text-[14px] leading-5 text-muted-foreground">{children}</div>
      </div>
      <ul className="grid gap-2.5 sm:grid-cols-2">
        {actions.map((a) => {
          const body = (
            <>
              <IconTile icon={a.icon} tone={a.tone} />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold leading-5 text-foreground">{a.title}</span>
                <span className="mt-0.5 block text-[13px] leading-[18px] text-muted-foreground">{a.text}</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
            </>
          );
          return (
            <li key={a.title}>
              {a.to ? (
                <Link to={a.to} className={ROW}>
                  {body}
                </Link>
              ) : (
                <button type="button" onClick={a.onClick} className={ROW}>
                  {body}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
