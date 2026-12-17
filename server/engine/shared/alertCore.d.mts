export declare const finite: (x: unknown) => x is number;
export declare function crossed(
  prev: number | undefined,
  curr: number,
  level: number,
  dir: "above" | "below" | "either",
): "up" | "down" | null;
export declare function oiWall(
  strikes: ReadonlyArray<{ strike: number; ceOi: number; peOi: number }> | undefined,
  side: "CE" | "PE",
): number;
export declare function zoneEntered(mem: { inZone?: boolean }, inZone: boolean): boolean;
export declare function coolingDown(lastFiredAt: number | undefined, now: number, cooldownMin: number): boolean;
