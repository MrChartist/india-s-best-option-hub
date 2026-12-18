import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Segmented } from "@/components/order-ticket/Segmented";
import { formatINR } from "@/lib/options/format";
import { marketProtectionPrice } from "../lib/fillModel";
import type { OrderVariant, TerminalConfig } from "../types";

interface Props {
  config: TerminalConfig;
  /** Spot LTP, used to show what the protection band means in rupees. */
  spot: number | null;
  onUpdate: <K extends keyof TerminalConfig>(key: K, value: TerminalConfig[K]) => void;
}

/** Compact on desktop; 44px touch targets on phones. */
const TRIGGER = "h-7 text-body-sm max-sm:h-11";

function Field({ label, id, children, hint }: { label: string; id?: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="flex flex-col gap-1 min-w-0">
      <Label id={id} className="text-[10px] text-muted-foreground font-normal">{label}</Label>
      {children}
      {hint && <span className="text-[10px] text-muted-foreground truncate">{hint}</span>}
    </div>
  );
}

const VARIANTS: Array<{ value: OrderVariant; label: string; title: string }> = [
  { value: "MARKET_PROTECT", label: "Protected", title: "Market with protection: sent as a limit at LTP ± the protection band" },
  { value: "MARKET", label: "Market", title: "Plain market order" },
  { value: "LIMIT", label: "Limit", title: "Limit order" },
];

/**
 * Order type and the market-protection band, as the shared ticket's segmented pills. The paper
 * exits (stop, target, trailing stop, move to cost, time exit) live in the Protect section below.
 */
export function ExecutionParamsBar({ config, spot, onUpdate }: Props) {
  const protectionHint = spot
    ? `Buy ≤ ${formatINR(marketProtectionPrice(spot, "BUY", config.protectionPct))}`
    : undefined;

  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Field label="Order type" id="oneclick-ot">
        <Segmented<OrderVariant>
          value={config.orderVariant}
          onChange={(v) => onUpdate("orderVariant", v)}
          ariaLabelledBy="oneclick-ot"
          options={VARIANTS}
          className="max-sm:[&>button]:h-11"
        />
      </Field>

      <Field label="Market protection %" hint={protectionHint}>
        <Select
          value={String(config.protectionPct)}
          onValueChange={(v) => onUpdate("protectionPct", Number(v))}
          disabled={config.orderVariant !== "MARKET_PROTECT"}
        >
          <SelectTrigger aria-label="Market protection %" className={TRIGGER}><SelectValue /></SelectTrigger>
          <SelectContent>
            {[1, 2, 3, 5, 10, 15, 20].map((p) => (
              <SelectItem key={p} value={String(p)}>{p}%</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    </div>
  );
}
