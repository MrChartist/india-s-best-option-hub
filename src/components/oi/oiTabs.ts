/** Tabs of the OI analysis explorer. The value is what `?tab=` holds in a link. */
export const OI_TABS = [
  { value: "oi-dist", label: "OI by strike" },
  { value: "oi-change", label: "OI change" },
  { value: "heatmap", label: "Heatmap" },
  { value: "buildup", label: "Buildup" },
  { value: "quadrant", label: "Quadrant" },
  { value: "top-oi", label: "Top strikes" },
  { value: "strike-pcr", label: "Strike PCR" },
  { value: "pcr", label: "PCR" },
  { value: "multi-expiry", label: "Multi-expiry" },
  { value: "replay", label: "Replay" },
  { value: "writer-delta", label: "Writer delta" },
  { value: "iv-smile", label: "IV smile" },
] as const;

export type OiTab = (typeof OI_TABS)[number]["value"];

export const readOiTab = (v: string | null): OiTab => OI_TABS.find((t) => t.value === v)?.value ?? "oi-dist";
