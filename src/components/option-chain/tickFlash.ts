/**
 * Tick flash: a 600 ms profit / loss wash on the chain cells whose value a tick just changed.
 *
 * Same look as the Watchlist price flash (wash-profit up, wash-loss down), but run with the Web
 * Animations API on the cell itself, so a flash costs no React state and no extra row render.
 * Off under reduced motion: the OS setting, unless Personalise › Motion says "full" or "reduced".
 */
import type { LegView, RowView } from "./chainModel";

export const TICK_FLASH_MS = 600;

/** Leg field → the column ids that show it. */
const FLASH_FIELDS: ReadonlyArray<readonly [field: "ltp" | "bidPrice" | "askPrice" | "volume" | "oi", columns: readonly string[]]> = [
  ["ltp", ["ltp"]],
  ["bidPrice", ["bid", "bidAsk"]],
  ["askPrice", ["ask", "bidAsk"]],
  ["volume", ["volume"]],
  ["oi", ["oi", "oiChg"]],
];

export interface CellChange {
  side: "CE" | "PE";
  column: string;
  dir: "up" | "down";
}

const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : NaN);

function legChanges(side: "CE" | "PE", a: LegView, b: LegView, out: CellChange[]): void {
  if (a === b || a.leg === b.leg) return;
  for (const [field, columns] of FLASH_FIELDS) {
    const before = num(a.leg[field]);
    const after = num(b.leg[field]);
    // Only a value replacing a value flashes: a blank filling in is not a move.
    if (!(before > 0) || !(after > 0) || before === after) continue;
    const dir = after > before ? "up" : "down";
    for (const column of columns) if (!out.some((c) => c.side === side && c.column === column)) out.push({ side, column, dir });
  }
}

/** Cells that changed between two renders of the same strike. Pure (tested). */
export function changedCells(prev: RowView, next: RowView): CellChange[] {
  const out: CellChange[] = [];
  if (prev === next || prev.strike !== next.strike) return out;
  legChanges("CE", prev.ce, next.ce, out);
  legChanges("PE", prev.pe, next.pe, out);
  return out;
}

/** True when motion should be reduced (Personalise override first, then the OS). */
export function motionReduced(): boolean {
  if (typeof document !== "undefined") {
    const pref = document.documentElement.getAttribute("data-motion");
    if (pref === "reduced") return true;
    if (pref === "full") return false;
  }
  try {
    return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

function washColour(token: "wash-profit" | "wash-loss"): string {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue(`--${token}`).trim();
    if (v) return `hsl(${v})`;
  } catch {
    /* no computed style (tests) */
  }
  return `hsl(var(--${token}))`;
}

/**
 * Flash the changed cells inside one row element. The wash is an inset shadow over the cell's own
 * fill (ITM, delta marker), so the cell returns to exactly its own colour when the flash ends.
 * Returns how many cells were flashed.
 */
export function flashRowCells(tr: HTMLElement, changes: readonly CellChange[]): number {
  if (changes.length === 0 || motionReduced()) return 0;
  const up = washColour("wash-profit");
  const down = washColour("wash-loss");
  let n = 0;
  for (const c of changes) {
    const td = tr.querySelector<HTMLElement>(`td[data-side="${c.side}"][data-col="${c.column}"]`);
    if (!td || typeof td.animate !== "function") continue;
    const colour = c.dir === "up" ? up : down;
    td.animate([{ boxShadow: `inset 0 0 0 999px ${colour}` }, { boxShadow: "inset 0 0 0 999px transparent" }], {
      duration: TICK_FLASH_MS,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
    });
    n++;
  }
  return n;
}
