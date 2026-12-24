import { useState, type CSSProperties } from "react";
import { brokerColor, brokerLogo } from "@/lib/brokerBrand";
import type { BrokerInfo } from "@/lib/brokerConfig";
import { cn } from "@/lib/utils";

/** A broker's logo on a white plate (many are dark marks), or its monogram in the brand colour. Decorative. */
export function BrokerLogo({ broker, className }: { broker: Pick<BrokerInfo, "id" | "logo">; className?: string }) {
  const [failed, setFailed] = useState(false);
  const src = failed ? null : brokerLogo(broker.id);
  return (
    <span
      aria-hidden="true"
      className={cn("grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-[10px]", src ? "bg-white p-1.5 ring-1 ring-black/10" : "bg-[hsl(var(--brand-tile))] text-body font-medium text-white", className)}
      style={{ "--brand-tile": brokerColor(broker.id) } as CSSProperties}
    >
      {src ? <img src={src} alt="" width={28} height={28} loading="lazy" decoding="async" className="h-full w-full object-contain" onError={() => setFailed(true)} /> : broker.logo}
    </span>
  );
}
