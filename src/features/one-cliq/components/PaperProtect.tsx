/**
 * 1Cliq's Protect section: the shared exits editor, applied to every PAPER fill and measured from
 * its fill price (so stops and targets are in points, percent or ₹ per lot, never an absolute
 * premium: the terminal fires two different legs). In LIVE mode the paper-engine exits are shown
 * disabled with the reason. Nothing here can reach a broker.
 */
import { ProtectSection } from "@/components/order-ticket/ProtectSection";
import { EMPTY_EXITS, type ExitDraft } from "@/components/order-ticket/exitDraft";
import type { ExecMode, TerminalConfig } from "../types";

export const LIVE_TRAIL_REASON = "Trailing stops, move-to-cost and time exits are run by our paper engine. Live exits stay with Close all (F6), Cancel all (F7) and the server risk engine.";

export function PaperProtect({ config, mode, lotSize, onUpdate }: { config: TerminalConfig; mode: ExecMode; lotSize: number | undefined; onUpdate: <K extends keyof TerminalConfig>(key: K, value: TerminalConfig[K]) => void }) {
  const draft: ExitDraft = config.paperExits ?? EMPTY_EXITS;
  const live = mode === "LIVE";
  return (
    <ProtectSection
      section="oneclick-protect"
      draft={draft}
      onDraft={(p) => onUpdate("paperExits", { ...draft, ...p })}
      basis={{ side: "BUY", entry: NaN, lotSize: lotSize ?? 0, lots: config.lots }}
      units={["pts", "pct", "rs"]}
      wide
      paperOnlyReason={live ? LIVE_TRAIL_REASON : undefined}
      footnote={
        live
          ? "Live mode: these exits are not sent with live orders."
          : "Paper only. Applied to each 1Cliq paper fill from its fill price (a stop sits below a buy and above a sell). They run while 1Cliq shows the contract's chain or Paper trading is open."
      }
    />
  );
}
