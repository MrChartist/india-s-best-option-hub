import type { ReactNode } from "react";
import { Info } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { touchHitArea } from "@/components/ui/touch-target";
import { cn } from "@/lib/utils";

/** The small ⓘ beside a label: explains it on hover, focus, click or tap. 24px to click, 44px to tap. */
export function HelpTip({ text, label = "What is this?" }: { text: ReactNode; label?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild openOnTap>
        <button
          type="button"
          aria-label={label}
          className={cn(
            touchHitArea,
            "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-pill text-muted-foreground transition-colors duration-fast before:absolute before:-inset-1 before:rounded-pill before:content-[''] hover:text-primary-ink hover:before:bg-primary/10 focus-visible:shadow-focus focus-visible:outline-none data-[state=delayed-open]:text-primary-ink data-[state=instant-open]:text-primary-ink",
          )}
        >
          <Info className="relative h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-[min(300px,calc(100vw-24px))] px-3 py-2 text-left text-body-sm font-normal normal-case leading-relaxed tracking-normal">{text}</TooltipContent>
    </Tooltip>
  );
}
