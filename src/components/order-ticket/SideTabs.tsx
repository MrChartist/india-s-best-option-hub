import type { Side } from "@/lib/options";
import { Segmented } from "./Segmented";

/** Buy / Sell as one two-segment control; B and S (and the arrow keys) switch it. */
export function SideTabs({ side, onSide, disabled, className, size = "md", label = "Order side", sellDisabledReason }: { side: Side; onSide: (s: Side) => void; disabled?: boolean; className?: string; size?: "md" | "sm"; label?: string; sellDisabledReason?: string }) {
  return (
    <Segmented<Side>
      value={side}
      onChange={onSide}
      ariaLabel={label}
      size={size}
      disabled={disabled}
      className={className}
      options={[
        { value: "BUY", tone: "buy", label: <>Buy{size === "md" ? <Kbd>B</Kbd> : null}</>, ariaLabel: "Buy" },
        { value: "SELL", tone: "sell", label: <>Sell{size === "md" ? <Kbd>S</Kbd> : null}</>, ariaLabel: "Sell", disabled: !!sellDisabledReason, title: sellDisabledReason },
      ]}
    />
  );
}

function Kbd({ children }: { children: string }) {
  return (
    <kbd aria-hidden="true" className="rounded border border-current/25 px-1 font-sans text-micro leading-4 opacity-70 [@media(pointer:coarse)]:hidden">
      {children}
    </kbd>
  );
}
