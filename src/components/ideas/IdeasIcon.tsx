import { createIcon } from "@/components/icons/createIcon";

const dot = { fill: "currentColor", stroke: "none" } as const;

/** Ideas: a bulb whose filament is a small payoff line. */
export const IdeasIcon = createIcon("IdeasIcon", <>
  <path d="M8.6 15.5a6 6 0 1 1 6.8 0c-.6.4-.9 1.1-.9 1.8v.2h-5v-.2c0-.7-.3-1.4-.9-1.8z" />
  <path d="M9.5 20.5h5" />
  <path d="M9.5 11.5h1.6l1.4-2.2 1.4 2.2h1.6" strokeOpacity="0.55" />
  <circle cx="12.5" cy="9.3" r="1.2" {...dot} />
</>);
