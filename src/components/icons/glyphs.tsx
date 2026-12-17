import { createIcon } from "./createIcon";

const soft = { fill: "currentColor", fillOpacity: 0.16, stroke: "none" } as const;
const dot = { fill: "currentColor", stroke: "none" } as const;

/** Trading glyphs for later adoption (not wired into the app yet). */
export const BuyIcon = createIcon("BuyIcon", <>
  <rect x="3.5" y="3.5" width="17" height="17" rx="5.5" {...soft} />
  <rect x="3.5" y="3.5" width="17" height="17" rx="5.5" />
  <path d="M12 16.5v-9M8 11.5l4-4 4 4" />
</>);
export const SellIcon = createIcon("SellIcon", <>
  <rect x="3.5" y="3.5" width="17" height="17" rx="5.5" {...soft} />
  <rect x="3.5" y="3.5" width="17" height="17" rx="5.5" />
  <path d="M12 7.5v9M8 12.5l4 4 4-4" />
</>);
export const CallIcon = createIcon("CallIcon", <>
  <path d="M6 18L18 6M9 6h9v9" />
</>);
export const PutIcon = createIcon("PutIcon", <>
  <path d="M6 6l12 12M18 9v9H9" />
</>);
export const StrikeIcon = createIcon("StrikeIcon", <>
  <path d="M12 3.5v17M3.5 12h5M15.5 12h5" />
  <circle cx="12" cy="12" r="3" />
</>);
export const SpotIcon = createIcon("SpotIcon", <>
  <circle cx="12" cy="12" r="3.2" {...dot} />
  <circle cx="12" cy="12" r="7.5" strokeOpacity="0.6" />
</>);
export const ExpiryIcon = createIcon("ExpiryIcon", <>
  <path d="M6.5 3.5h11M6.5 20.5h11M7.5 3.5c0 4 4.5 5 4.5 8.5s-4.5 4.5-4.5 8.5M16.5 3.5c0 4-4.5 5-4.5 8.5s4.5 4.5 4.5 8.5" />
  <path d="M9.5 18.5h5" strokeOpacity="0.6" />
</>);
export const OiIcon = createIcon("OiIcon", <>
  <circle cx="8" cy="12" r="4.6" />
  <path d="M15 7.5h4M17 7.5v9M15 16.5h4" />
</>);
export const IvIcon = createIcon("IvIcon", <>
  <path d="M3.8 7h4M5.8 7v10M3.8 17h4" />
  <path d="M11 7l3.7 10L18.4 7" />
</>);
export const DeltaIcon = createIcon("DeltaIcon", <>
  <path d="M12 4.5l8 15H4z" {...soft} />
  <path d="M12 4.5l8 15H4z" />
</>);
export const PayoffIcon = createIcon("PayoffIcon", <>
  <path d="M4 3.5v16.5h16.5" strokeOpacity="0.55" />
  <path d="M7 16.5h4l3.5-7.5h4" />
</>);
export const BasketIcon = createIcon("BasketIcon", <>
  <path d="M3.5 9.5h17l-1.6 8.6a2.2 2.2 0 0 1-2.2 1.9H7.3a2.2 2.2 0 0 1-2.2-1.9z" />
  <path d="M8.5 9.5l3-5M15.5 9.5l-3-5M9.5 13v3.5M14.5 13v3.5" />
</>);
export const RefreshIcon = createIcon("RefreshIcon", <>
  <path d="M19.5 12a7.5 7.5 0 0 1-13.2 4.9M4.5 12a7.5 7.5 0 0 1 13.2-4.9" />
  <path d="M18 3.5v4h-4M6 20.5v-4h4" />
</>);
export const SearchIcon = createIcon("SearchIcon", <>
  <circle cx="10.5" cy="10.5" r="6.5" />
  <path d="M15.5 15.5l5 5" />
</>);
export const BellIcon = createIcon("BellIcon", <>
  <path d="M6.6 17.5V11a5.4 5.4 0 0 1 10.8 0v6.5l1.5 2H5.1z" />
  <path d="M10 21a2 2 0 0 0 4 0" />
</>);
export const GlyphSettingsIcon = createIcon("GlyphSettingsIcon", <>
  <circle cx="12" cy="12" r="3" />
  <path d="M12 2.8v2.7M12 18.5v2.7M2.8 12h2.7M18.5 12h2.7M5.5 5.5l1.9 1.9M16.6 16.6l1.9 1.9M18.5 5.5l-1.9 1.9M7.4 16.6l-1.9 1.9" />
  <circle cx="12" cy="12" r="6.4" strokeOpacity="0.55" />
</>);
