/**
 * Grouped settings list (iOS / System Settings style): each section is a captioned card, each row a
 * label (with an optional quiet description) and its control. Rows stack on narrow phones when the
 * control is wide, so nothing scrolls sideways at 320 px.
 */
import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Grows a 40x24 switch's hit area to at least 44x44 without changing how it looks. */
export const SWITCH_HIT = "relative after:absolute after:-inset-x-1 after:-inset-y-2.5 after:content-['']";

export function SettingsSection({
  id,
  title,
  description,
  action,
  children,
  className,
}: {
  id?: string;
  title: string;
  description?: ReactNode;
  /** Right-aligned header control, e.g. a section reset. */
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const headingId = useId();
  return (
    <section id={id} aria-labelledby={headingId} className={cn("scroll-mt-[var(--shell-top)] space-y-2", className)}>
      <div className="flex min-h-9 items-end justify-between gap-3 px-1">
        <div className="min-w-0">
          <h2 id={headingId} className="text-headline text-foreground">
            {title}
          </h2>
          {description ? <p className="mt-0.5 text-body-sm font-regular text-muted-foreground">{description}</p> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      <div className="divide-y divide-border overflow-hidden rounded-tile border border-border bg-card">{children}</div>
    </section>
  );
}

export interface SettingsRowProps {
  label: string;
  description?: ReactNode;
  /** Id of the control. Its label is `${controlId}-label` and its description `${controlId}-desc`. */
  controlId: string;
  /** Render the label as a <label for> (for inputs and switches). Radio groups use aria-labelledby. */
  htmlLabel?: boolean;
  /** Put the control under the label below `sm` (wide controls such as segmented pickers). */
  stack?: boolean;
  children: ReactNode;
}

export function SettingsRow({ label, description, controlId, htmlLabel = false, stack = false, children }: SettingsRowProps) {
  const labelId = `${controlId}-label`;
  const LabelTag = htmlLabel ? "label" : "span";
  return (
    <div
      className={cn(
        "flex min-h-[52px] gap-x-4 gap-y-2.5 px-4 py-3",
        stack ? "flex-col sm:flex-row sm:items-center sm:justify-between" : "items-center justify-between",
      )}
    >
      <div className="min-w-0 flex-1">
        <LabelTag id={labelId} {...(htmlLabel ? { htmlFor: controlId } : {})} className="block text-body text-foreground">
          {label}
        </LabelTag>
        {description ? (
          <p id={`${controlId}-desc`} className="mt-0.5 text-body-sm font-regular text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      <div className={cn("flex min-w-0 shrink-0 items-center", stack && "max-sm:w-full")}>{children}</div>
    </div>
  );
}
