/** Holds the space of a section below the fold and draws it when the reader gets near, so the first screen is fast and still. */
import type { ReactNode } from "react";
import { DeferUntilVisible } from "@/components/DeferUntilVisible";

export function Later({ height, children, rootMargin = "300px" }: { height: number; children: ReactNode; rootMargin?: string }) {
  return (
    <DeferUntilVisible rootMargin={rootMargin} className="min-w-0" fallback={<div className="rounded-[20px] border border-border bg-card" style={{ height }} aria-hidden="true" />}>
      {children}
    </DeferUntilVisible>
  );
}
