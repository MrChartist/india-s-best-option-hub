import { useState } from "react";
import { History, Loader2, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { addCalendarDays, formatDateIST, previousTradingDay } from "@/lib/options";
import { defaultReplayReader, loadReplay, REPLAY_SOURCE_LABEL, replayLabel, type ReplayData, type ReplayReader } from "@/lib/strategyLab/replay";

export interface ReplayControlProps {
  symbol: string;
  /** Today's IST date. */
  today: string;
  /** The legs' expiries, also looked up in the store. */
  legExpiries: string[];
  active: ReplayData | null;
  onLoaded: (data: ReplayData) => void;
  onExit: () => void;
  /** Phones: the label stays visible under the icon. */
  labelled?: boolean;
  /** Injected in tests. */
  reader?: ReplayReader;
}

/** Toolbar button + popover: pick a past date and time, load what is stored for it, or say there is nothing. */
export function ReplayControl({ symbol, today, legExpiries, active, onLoaded, onExit, labelled, reader }: ReplayControlProps) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(() => previousTradingDay(today));
  const [time, setTime] = useState("15:30");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await loadReplay({ symbol, date, time, today, extraExpiries: legExpiries, reader: reader ?? defaultReplayReader() });
      if (res.status === "ok") {
        onLoaded(res.data);
        setOpen(false);
      } else {
        setMessage(res.message);
      }
    } catch {
      setMessage("The stored history could not be read in this browser.");
    } finally {
      setBusy(false);
    }
  };

  if (active) {
    return (
      <Button type="button" size="sm" variant="secondary" onClick={onExit} title={`${replayLabel(active)} · ${REPLAY_SOURCE_LABEL[active.source]}`}>
        <LogOut /> <span>{labelled ? "Today" : "Back to today"}</span>
      </Button>
    );
  }

  return (
    <Popover open={open} onOpenChange={(o) => (setOpen(o), o && setMessage(null))}>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="secondary" title="Build or check the strategy as of an earlier day, from stored prices">
          <History /> <span className={labelled ? undefined : "sr-only 2xl:not-sr-only"}>Replay</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(20rem,calc(100vw-2rem))] space-y-3 p-3" align="end">
        <div>
          <p className="font-medium">Build as of a past date</p>
          <p className="text-body-sm text-muted-foreground">Uses only prices stored on this device: chain snapshots this browser recorded, or NSE bhavcopy closes the backtester cached.</p>
        </div>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <div className="space-y-1">
            <Label htmlFor="sb-replay-date" className="text-body-sm">
              Date
            </Label>
            <Input id="sb-replay-date" type="date" value={date} max={addCalendarDays(today, -1)} min={addCalendarDays(today, -400)} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sb-replay-time" className="text-body-sm">
              Time (IST)
            </Label>
            <Input id="sb-replay-time" type="time" value={time} min="09:15" max="15:30" step={300} onChange={(e) => setTime(e.target.value)} className="w-[7.5rem]" />
          </div>
        </div>
        {message && (
          <p role="alert" className="rounded-[12px] border border-warning/50 px-2.5 py-2 text-body-sm">
            {message}
          </p>
        )}
        <Button type="button" className="w-full" onClick={load} disabled={busy || !date}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : <History />} Load {date ? formatDateIST(date) : ""}
        </Button>
      </PopoverContent>
    </Popover>
  );
}

/** The page-level notice while a replay is on: what date, from where, and the way back. */
export function ReplayBanner({ data, missing, onExit }: { data: ReplayData; missing: string[]; onExit: () => void }) {
  return (
    <div role="status" className="flex flex-col gap-2 rounded-tile border border-border bg-card px-3 py-2.5 text-body-sm sm:flex-row sm:items-center">
      <History className="hidden h-4 w-4 shrink-0 text-info sm:block" aria-hidden="true" />
      <div className="min-w-0 flex-1 leading-relaxed">
        <p className="font-semibold">
          <span className="font-num">{replayLabel(data)}</span> · {REPLAY_SOURCE_LABEL[data.source]}
        </p>
        <p className="text-muted-foreground">
          Spot, premiums, IV and time to expiry are as they were then{data.source === "bhavcopy" ? " (end-of-day closes; IV solved from them)" : ""}. Templates and new legs price off that day&apos;s chain.
        </p>
        {missing.length > 0 && (
          <p className="mt-1 font-medium text-foreground">
            No stored price on that day for {missing.join(", ")}. {missing.length === 1 ? "Its premium is" : "Their premiums are"} left as entered, not from that day.
          </p>
        )}
      </div>
      <Button type="button" size="sm" variant="outline" onClick={onExit} className="shrink-0">
        <LogOut /> Back to today
      </Button>
    </div>
  );
}
