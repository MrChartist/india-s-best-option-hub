/** Open paper positions at their last mark, with the total unrealised P&L (unrealisedPnl). */
import { useEffect, useState } from "react";
import { DASH, formatINR, formatNumberIN, formatTimeIST } from "@/lib/options";
import { PAPER_KEY, contractLabel, loadPaper, unrealisedPnl, type PaperState } from "@/lib/paperTrading";
import { cn } from "@/lib/utils";
import type { WidgetProps } from "../types";
import { OpenLink, Row, WidgetEmpty } from "./util";
import { num, toneOf } from "./format";

const signedINR = (v: number) => (Number.isFinite(v) ? `${v > 0 ? "+" : v < 0 ? "\u2212" : ""}${formatINR(Math.abs(v))}` : DASH);

/** The saved paper account, re-read when the Paper trading page saves in another tab. */
function usePaperState(): PaperState | null {
  const [state, setState] = useState(() => loadPaper());
  useEffect(() => {
    const on = (e: StorageEvent) => {
      if (e.key === null || e.key === PAPER_KEY) setState(loadPaper());
    };
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
  }, []);
  return state;
}

export default function PaperPnlWidget({ settings }: WidgetProps) {
  const rows = num(settings, "rows", 5);
  const state = usePaperState();
  const open = (state?.positions ?? []).filter((p) => p.netLots !== 0);
  if (open.length === 0) return <WidgetEmpty text="No open paper positions" hint="Practise a trade without real money." action={<OpenLink to="/paper-trading">Paper trading</OpenLink>} />;
  const total = unrealisedPnl(open);
  const marked = open.reduce((t, p) => Math.max(t, p.markAt ?? 0), 0);
  return (
    <div className="space-y-2">
      <div>
        <p className="text-label text-muted-foreground">Unrealised P&amp;L</p>
        <p className={cn("font-num text-num-lg tabular-nums", toneOf(total))}>{signedINR(total)}</p>
        <p className="text-body-sm text-muted-foreground">
          {formatNumberIN(open.length)} open {open.length === 1 ? "position" : "positions"}
          {marked > 0 ? ` · marked ${formatTimeIST(marked)} IST` : " · at entry price until marked"}
        </p>
      </div>
      <ul aria-label="Open paper positions">
        {open.slice(0, rows).map((p) => {
          const pnl = unrealisedPnl([p]);
          return <Row key={p.key} left={`${contractLabel(p)} · ${p.netLots > 0 ? "+" : "\u2212"}${formatNumberIN(Math.abs(p.netLots))} lot${Math.abs(p.netLots) === 1 ? "" : "s"}`} right={<span className={toneOf(pnl)}>{signedINR(pnl)}</span>} />;
        })}
      </ul>
      <OpenLink to="/paper-trading">Paper trading</OpenLink>
    </div>
  );
}
