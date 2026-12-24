import type { ComponentType } from "react";
import { MoreHorizontal } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useIsMobile } from "@/hooks/use-mobile";

export interface MoreAction {
  icon: ComponentType<{ className?: string }>;
  label: string;
  to?: string;
  onClick?: () => void;
  disabled?: boolean;
}

/** A page's lesser actions: ordinary buttons where there is room, one ⋯ menu on phones (instead of a row cut off at the edge). */
export function MoreActions({ actions, label = "More actions" }: { actions: MoreAction[]; label?: string }) {
  const phone = useIsMobile();
  if (!phone) {
    return (
      <>
        {actions.map((a) =>
          a.to ? (
            <Button key={a.label} asChild variant="outline" size="sm">
              <Link to={a.to}>
                <a.icon aria-hidden="true" /> {a.label}
              </Link>
            </Button>
          ) : (
            <Button key={a.label} variant="outline" size="sm" onClick={a.onClick} disabled={a.disabled}>
              <a.icon aria-hidden="true" /> {a.label}
            </Button>
          ),
        )}
      </>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon" className="h-11 w-11 shrink-0" aria-label={label}>
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[220px]">
        {actions.map((a) =>
          a.to ? (
            <DropdownMenuItem key={a.label} asChild className="min-h-11 gap-2.5">
              <Link to={a.to}>
                <a.icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> {a.label}
              </Link>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem key={a.label} onSelect={a.onClick} disabled={a.disabled} className="min-h-11 gap-2.5">
              <a.icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> {a.label}
            </DropdownMenuItem>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
