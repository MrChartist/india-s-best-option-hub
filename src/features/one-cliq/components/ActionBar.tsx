import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Ban, RefreshCw, XOctagon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ArmState } from "../types";

interface Props {
  armState: ArmState;
  busy: boolean;
  /** A LIVE panic-close/cancel sweep is already in flight — see usePanicActions. */
  panicBusy?: boolean;
  awaitingCloseAllConfirm: boolean;
  onBuyCall: () => void;
  onSellCall: () => void;
  onBuyPut: () => void;
  onSellPut: () => void;
  onCloseAll: () => void;
  onCancelAll: () => void;
  onRefresh: () => void;
}

/** Each button carries its key, so the keymap is learned by using the mouse. Hidden on phones (no keyboard). */
function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="ml-1.5 px-1 py-0.5 rounded bg-background/25 text-[9px] font-mono leading-none border border-current/20 max-sm:hidden">
      {children}
    </kbd>
  );
}

/** Order buttons: 44px tall and half the row each on phones, content-sized from `sm` up. */
const ORDER_BTN = "h-11 px-5 text-[15px] font-semibold max-sm:h-12 max-sm:w-full max-sm:min-w-0 max-sm:px-2";
const BUY = "bg-bullish text-bullish-foreground hover:bg-bullish/90";

/**
 * Panic buttons read as destructive everywhere: a red hairline capsule on wider screens, a solid
 * full-width 44px red button on phones. The armed "press F6 again" state is always solid.
 */
const PANIC_BTN =
  "shrink-0 border-bearish/50 bg-transparent text-bearish hover:border-bearish hover:bg-bearish/10 hover:text-bearish " +
  "max-sm:h-11 max-sm:w-full max-sm:whitespace-normal max-sm:border-transparent max-sm:bg-destructive " +
  "max-sm:text-destructive-foreground max-sm:hover:bg-destructive/90 max-sm:hover:text-destructive-foreground";

/** The classes the panic group container carries; exported so the layout test pins them. */
export const PANIC_GROUP_CLASS =
  "flex flex-col max-sm:flex-1 sm:flex-row sm:items-center gap-2 rounded-xl border border-bearish/40 p-2";

/**
 * The execution row.
 *
 * Three groups that never share space: calls, puts and the panic exits (F6 / F7). The panic
 * exits sit in their own tinted container with clear spacing around it, so an order button can
 * never be drawn over them at any width:
 * - phones: calls row, puts row, then the panic group last, stacked full width with 44px targets;
 * - `sm` to `2xl`: calls left and puts right on one row, the panic group centred on its own row;
 * - `2xl` and up: calls | panic | puts on one row, the panic group in a grid track that cannot
 *   shrink below its content.
 *
 * Deliberately no split dropdowns on the four order buttons: that would put eight targets in the
 * highest-stakes row. Order type lives one row up.
 */
export function ActionBar({
  armState, busy, panicBusy, awaitingCloseAllConfirm,
  onBuyCall, onSellCall, onBuyPut, onSellPut, onCloseAll, onCancelAll, onRefresh,
}: Props) {
  const disabled = busy || armState !== "HOT";
  const title = armState === "HOT" ? undefined : "Arm one-click (O) to enable execution";
  const panicTitle = panicBusy ? "A panic sweep is already running" : undefined;

  return (
    <div
      data-testid="oneclick-action-bar"
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-[auto_1fr_auto] 2xl:items-center"
    >
      <div role="group" aria-label="Call orders" className="grid grid-cols-2 gap-2 sm:flex sm:items-center sm:justify-start">
        <Button
          variant="destructive" className={ORDER_BTN}
          disabled={disabled} title={title} onClick={onSellCall}
        >
          <ArrowDown /> Sell call <Kbd>↓</Kbd>
        </Button>
        <Button
          className={cn(BUY, ORDER_BTN)}
          disabled={disabled} title={title} onClick={onBuyCall}
        >
          <ArrowUp /> Buy call <Kbd>↑</Kbd>
        </Button>
      </div>

      <div
        role="group" aria-label="Put orders"
        className="grid grid-cols-2 gap-2 sm:flex sm:items-center sm:justify-end 2xl:order-3"
      >
        <Button
          className={cn(BUY, ORDER_BTN)}
          disabled={disabled} title={title} onClick={onBuyPut}
        >
          <ArrowRight /> Buy put <Kbd>→</Kbd>
        </Button>
        <Button
          variant="destructive" className={ORDER_BTN}
          disabled={disabled} title={title} onClick={onSellPut}
        >
          <ArrowLeft /> Sell put <Kbd>←</Kbd>
        </Button>
      </div>

      <div className="flex items-center gap-2 pt-1 sm:col-span-2 sm:justify-center sm:pt-0 2xl:order-2 2xl:col-span-1 2xl:px-4">
        <Button
          size="icon" variant="ghost" onClick={onRefresh}
          aria-label="Refresh positions" title="Refresh positions"
          className="order-last shrink-0 max-sm:h-11 max-sm:w-11"
        >
          <RefreshCw />
        </Button>
        <div role="group" aria-label="Panic exits" data-testid="oneclick-panic-group" className={PANIC_GROUP_CLASS}>
          <Button
            variant={awaitingCloseAllConfirm ? "destructive" : "outline"}
            className={awaitingCloseAllConfirm ? "shrink-0 max-sm:h-11 max-sm:w-full max-sm:whitespace-normal" : PANIC_BTN}
            disabled={panicBusy}
            title={panicTitle}
            onClick={onCloseAll}
          >
            <XOctagon />
            {awaitingCloseAllConfirm ? "Press F6 again to confirm" : "Close all positions"}
            <Kbd>F6</Kbd>
          </Button>
          <Button
            variant="outline"
            className={PANIC_BTN}
            disabled={panicBusy}
            title={panicTitle}
            onClick={onCancelAll}
          >
            <Ban /> Cancel all orders <Kbd>F7</Kbd>
          </Button>
        </div>
      </div>
    </div>
  );
}
