/** Alert rules (enabled first) and when each last fired, from the shared alert store. */
import { useSyncExternalStore } from "react";
import { alertStore, lastFiredByRule, ruleTitle } from "@/lib/alerts";
import { formatDateIST, formatNumberIN, formatTimeIST, istDateString } from "@/lib/options";
import type { WidgetProps } from "../types";
import { OpenLink, Row, WidgetEmpty } from "./util";
import { num } from "./format";

function firedLabel(at: number | undefined): string {
  if (!at) return "Not fired";
  return istDateString(new Date(at)) === istDateString(new Date()) ? `Fired ${formatTimeIST(at)}` : `Fired ${formatDateIST(at)}`;
}

export default function AlertsWidget({ settings }: WidgetProps) {
  const rows = num(settings, "rows", 5);
  const { rules, log } = useSyncExternalStore(alertStore.subscribe, alertStore.getState, alertStore.getState);
  if (rules.length === 0) return <WidgetEmpty text="No alerts yet" hint="Get told when price, PCR or OI crosses a level." action={<OpenLink to="/alerts">Create an alert</OpenLink>} />;
  const last = lastFiredByRule(log);
  const sorted = [...rules].sort((a, b) => Number(b.enabled) - Number(a.enabled) || (last[b.id] ?? 0) - (last[a.id] ?? 0));
  const active = rules.filter((r) => r.enabled).length;
  return (
    <div className="space-y-2">
      <p className="text-body-sm text-muted-foreground">
        {formatNumberIN(active)} of {formatNumberIN(rules.length)} active
      </p>
      <ul aria-label="Alert rules">
        {sorted.slice(0, rows).map((r) => (
          <Row key={r.id} className={r.enabled ? undefined : "text-muted-foreground"} left={`${r.symbol === "ANY" ? "" : `${r.symbol} · `}${ruleTitle(r)}`} right={<span className="text-body-sm text-muted-foreground">{r.enabled ? firedLabel(last[r.id]) : "Paused"}</span>} />
        ))}
      </ul>
      <OpenLink to="/alerts">Alerts</OpenLink>
    </div>
  );
}
