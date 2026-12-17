/**
 * Layering check: the pure strategy libs (strategy, strategyLab, ideas) must not import React UI code
 * from src/components, directly or through another lib module they import.
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = resolve(__dirname, "../../..");
const ROOTS = ["lib/strategy", "lib/strategyLab", "lib/ideas"];

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== "__tests__") out.push(...sourceFiles(p));
    } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

/** Module specifiers of static and dynamic imports and re-exports (type-only ones skipped when `runtimeOnly`). */
function specifiers(file: string, runtimeOnly: boolean): string[] {
  const text = readFileSync(file, "utf8");
  const re = /(import|export)\s+(type\s)?[^;]*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
  const out: string[] = [];
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (runtimeOnly && m[2]) continue;
    out.push(m[3] ?? m[4]);
  }
  return out;
}

function resolveLocal(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? join(SRC, spec.slice(2)) : spec.startsWith(".") ? resolve(dirname(from), spec) : null;
  if (!base) return null;
  for (const cand of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(cand) && statSync(cand).isFile()) return cand;
  }
  return null;
}

describe("lib layering", () => {
  // Files in ROOTS may not import src/components at all (not even types). Other lib modules they pull
  // in are followed through runtime imports only: a type-only import is erased from the bundle.
  it("strategy, strategyLab and ideas never reach src/components", () => {
    const inRoots = (f: string) => ROOTS.some((r) => relative(join(SRC, r), f).split(/[\\/]/)[0] !== "..");
    const seen = new Set<string>();
    const offenders: string[] = [];
    const queue = ROOTS.flatMap((r) => sourceFiles(join(SRC, r)));
    while (queue.length) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      for (const spec of specifiers(file, !inRoots(file))) {
        const target = resolveLocal(file, spec);
        if (!target) continue;
        const rel = relative(SRC, target);
        if (rel.startsWith("components")) offenders.push(`${relative(SRC, file)} → ${spec}`);
        else if (rel.startsWith("lib")) queue.push(target);
      }
    }
    expect(seen.size).toBeGreaterThan(10);
    expect(offenders).toEqual([]);
  });
});
