import type { CSSProperties } from "react";
import type { Tone } from "@/components/ui/icon-tile";

/** Inline text colour for one of the app's label tones. */
export const toneInk = (tone: Tone): CSSProperties => ({ color: `hsl(var(--tone-${tone}-ink))` });
