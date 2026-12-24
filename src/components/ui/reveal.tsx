import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { usePhone } from "@/components/strategy/usePhone";
import { cn } from "@/lib/utils";

export interface RevealProps {
  /** What is inside, in plain words: "Margin breakdown". */
  label: ReactNode;
  hint?: ReactNode;
  /** "row" is a full-width card; "line" is a quiet row inside a card. */
  look?: "row" | "line";
  /** Fold on every screen, not only on phones. */
  always?: boolean;
  /** Skip the fold, for example when the content explains a problem. */
  off?: boolean;
  icon?: ReactNode;
  className?: string;
  children: ReactNode;
}

/**
 * Detail that most people do not need, one tap away. Phones start with it closed every time, so a page
 * always opens on its one answer; wider screens have room and show the content directly. The content is
 * only built once it is opened.
 */
export function Reveal({ label, hint, look = "row", always = false, off = false, icon, className, children }: RevealProps) {
  const phone = usePhone();
  const id = useId();
  const [open, setOpen] = useState(false);
  if (off || (!phone && !always)) return <>{children}</>;
  return (
    <div className={cn("min-w-0", className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "flex w-full items-center gap-3 text-left focus-visible:shadow-focus focus-visible:outline-none",
          look === "row" ? "min-h-[56px] rounded-[16px] border border-border bg-card px-4 py-2 hover:border-foreground/40" : "min-h-11 rounded-chip",
        )}
      >
        {icon}
        <span className="min-w-0 flex-1">
          <span className={cn("block font-semibold leading-5", look === "row" ? "text-[15px]" : typeof label === "string" ? "text-[14px] text-primary-ink" : "text-[14px]")}>{label}</span>
          {hint ? <span className="block text-[13px] leading-[18px] text-muted-foreground">{hint}</span> : null}
        </span>
        <ChevronDown className={cn("h-5 w-5 shrink-0 text-muted-foreground transition-transform duration-base motion-reduce:transition-none", open && "rotate-180")} aria-hidden="true" />
      </button>
      {open ? (
        <div id={id} className={look === "row" ? "mt-2 space-y-3" : "mt-2"}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
