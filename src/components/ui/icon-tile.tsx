import type { ComponentType } from "react";
import { cn } from "@/lib/utils";

/** One colour per subject, so a settings page can be scanned by colour. Never used for gain or loss. */
export type Tone = "blue" | "green" | "orange" | "purple" | "teal" | "indigo" | "pink" | "slate";

/** White icon on a solid colour plate (settings rows and cards). Decorative: the text beside it carries the meaning. */
export function IconTile({ icon: Icon, tone, size = "md", className }: { icon: ComponentType<{ className?: string }>; tone: Tone; size?: "sm" | "md"; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("grid shrink-0 place-items-center text-white", size === "md" ? "h-10 w-10 rounded-[10px] [&_svg]:size-5" : "h-7 w-7 rounded-[8px] [&_svg]:size-4", className)}
      style={{ backgroundColor: `hsl(var(--tone-${tone}))` }}
    >
      <Icon />
    </span>
  );
}
