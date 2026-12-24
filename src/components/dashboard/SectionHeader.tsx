import type { ComponentType, ReactNode } from "react";
import { IconTile, type Tone } from "@/components/ui/icon-tile";
import { InfoTooltip } from "./InfoTooltip";
import { useDensityClasses } from "./density";
import { cn } from "@/lib/utils";

interface Props {
  title: string;
  subtitle?: string;
  icon?: ComponentType<{ className?: string }>;
  /** Subject colour of the icon plate. */
  tone?: Tone;
  tooltip?: string;
  /** Right-aligned controls (status chip, links). */
  actions?: ReactNode;
  id?: string;
}

export function SectionHeader({ title, subtitle, icon, tone = "slate", tooltip, actions, id }: Props) {
  const d = useDensityClasses();
  return (
    <div className={cn("flex items-center gap-2 px-0.5", d.section)}>
      {icon && <IconTile icon={icon} tone={tone} size="sm" />}
      <div className="flex min-w-0 items-center gap-0.5">
        <h2 id={id} className="text-[16px] font-[550] leading-6 tracking-[-0.01em] text-foreground">{title}</h2>
        {tooltip && <InfoTooltip text={tooltip} label={`About ${title}`} />}
      </div>
      {subtitle && <p className="hidden min-w-0 flex-1 truncate text-body-sm text-muted-foreground sm:block">{subtitle}</p>}
      {actions ? <div className="ml-auto flex shrink-0 items-center gap-1.5">{actions}</div> : null}
    </div>
  );
}
