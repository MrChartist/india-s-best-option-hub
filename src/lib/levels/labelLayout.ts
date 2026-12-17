/**
 * Collision-free vertical placement for price-level labels.
 *
 * Each label wants to sit centred on its line (y in px, 0 at the top). Labels that would overlap
 * are merged into a block that is centred on the mean of its members' wanted positions, then the
 * block is kept inside [min, max]. Repeats until no blocks overlap, so the result keeps the input
 * order top to bottom and moves each label as little as the stack allows.
 */

export interface LabelSlot {
  id: string;
  /** Wanted centre, in px from the top. */
  y: number;
}

export interface LabelLayoutOptions {
  /** Label height plus the gap between two labels, in px. */
  pitch: number;
  /** Smallest allowed centre (default -Infinity). */
  min?: number;
  /** Largest allowed centre (default +Infinity). */
  max?: number;
}

interface Block {
  ids: string[];
  wants: number[];
  /** Centre of the first label in the block. */
  top: number;
}

const clampBlock = (b: Block, pitch: number, min: number, max: number) => {
  const span = (b.ids.length - 1) * pitch;
  // Too tall to fit: pin to the top edge and let it run over the bottom.
  if (span > max - min) {
    b.top = min;
    return;
  }
  b.top = Math.min(max - span, Math.max(min, b.top));
};

const centreBlock = (b: Block, pitch: number) => {
  // Centre the block on the mean wanted position (offset by each label's index in the block).
  const mean = b.wants.reduce((s, w, i) => s + (w - i * pitch), 0) / b.wants.length;
  b.top = mean;
};

/**
 * Place labels so that no two centres are closer than `pitch`. Non-finite inputs are dropped.
 * Returns a map from id to the placed centre.
 */
export function layoutLabels(slots: readonly LabelSlot[], { pitch, min = -Infinity, max = Infinity }: LabelLayoutOptions): Map<string, number> {
  const out = new Map<string, number>();
  const p = Number.isFinite(pitch) && pitch > 0 ? pitch : 0;
  const sorted = slots.filter((s) => s && Number.isFinite(s.y)).slice().sort((a, b) => a.y - b.y || a.id.localeCompare(b.id));
  let blocks: Block[] = sorted.map((s) => {
    const b: Block = { ids: [s.id], wants: [s.y], top: s.y };
    clampBlock(b, p, min, max);
    return b;
  });
  for (let guard = 0; guard < sorted.length + 2; guard++) {
    let merged = false;
    const next: Block[] = [];
    for (const b of blocks) {
      const prev = next[next.length - 1];
      if (prev && b.top < prev.top + prev.ids.length * p - 1e-9) {
        prev.ids.push(...b.ids);
        prev.wants.push(...b.wants);
        centreBlock(prev, p);
        clampBlock(prev, p, min, max);
        merged = true;
      } else next.push(b);
    }
    blocks = next;
    if (!merged) break;
  }
  for (const b of blocks) b.ids.forEach((id, i) => out.set(id, b.top + i * p));
  return out;
}

/** Capsule label height and the pitch between two stacked capsules, in px. */
export const CAPSULE_H = 18;
export const CAPSULE_PITCH = CAPSULE_H + 2;

export interface PlacedLabel<L extends { id: string } = { id: string }> {
  level: L;
  /** Where the line is. */
  lineY: number;
  /** Where the capsule's centre is (after collision nudging). */
  y: number;
}

/** Tightest pitch when a pane is too short for every capsule: they overlap by their padding only. */
export const CAPSULE_MIN_PITCH = 15;

/**
 * Place capsules for levels whose lines are at `lineY`, keeping them inside [0, height]. When the
 * pane is too short for every capsule at the full pitch, the pitch shrinks (down to
 * CAPSULE_MIN_PITCH, where capsules overlap by their padding but the text stays clear).
 */
export function placeLabels<L extends { id: string }>(items: ReadonlyArray<{ level: L; lineY: number }>, height: number): PlacedLabel<L>[] {
  const half = CAPSULE_H / 2 + 1;
  const n = items.length;
  const fit = n > 1 ? (height - 2 * half) / (n - 1) : CAPSULE_PITCH;
  const pitch = Math.max(CAPSULE_MIN_PITCH, Math.min(CAPSULE_PITCH, fit));
  const pos = layoutLabels(
    items.map((i) => ({ id: i.level.id, y: i.lineY })),
    { pitch, min: half, max: Math.max(half, height - half) },
  );
  return items.flatMap((i) => {
    const y = pos.get(i.level.id);
    return y === undefined ? [] : [{ level: i.level, lineY: i.lineY, y }];
  });
}
