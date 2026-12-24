/**
 * "Other tools" (Broker settings): pick Excel, scripts or an AI assistant, choose what to read, and see
 * the real answer next to the thing to copy. Never shows sample numbers: no data means dashes and a reason.
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bot, Check, Copy, Download, ExternalLink, FileSpreadsheet, RefreshCw, TerminalSquare, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PROXY_BASE } from "@/lib/api/proxyClient";
import { chainLink, claudeCodeCommand, excelFormula, fetchLocalPreview, mcpSettings, pythonSnippet, type LocalPreview, type SummaryField } from "@/lib/api/localApi";
import { DASH, formatDateIST, formatNumberIN, formatOI, formatStrike } from "@/lib/options";
import { INDEX_SYMBOLS } from "@/lib/dashboards/catalog";
import { cn } from "@/lib/utils";

const GUIDE_URL = "https://github.com/MrChartist/india-s-best-option-hub/blob/main/docs/LOCAL-API.md";

type Tool = "excel" | "scripts" | "assistant";

const TOOLS: Array<{ id: Tool; title: string; line: string; icon: LucideIcon }> = [
  { id: "excel", title: "Excel", line: "Live numbers in a cell", icon: FileSpreadsheet },
  { id: "scripts", title: "Python and CSV", line: "The whole option chain", icon: TerminalSquare },
  { id: "assistant", title: "AI assistant", line: "Ask about the market", icon: Bot },
];

const FIELDS: Array<{ id: SummaryField; label: string; dp: number }> = [
  { id: "spot", label: "Spot price", dp: 2 },
  { id: "pcr", label: "PCR", dp: 3 },
  { id: "maxPain", label: "Max pain", dp: 0 },
  { id: "atmIv", label: "ATM IV", dp: 2 },
  { id: "atmStrike", label: "ATM strike", dp: 0 },
];

const num = (v: number | null | undefined, dp: number) => (v === null || v === undefined ? DASH : formatNumberIN(v, dp));

function CopyButton({ text, children, ...props }: { text: string; children: ReactNode; variant?: "outline"; disabled?: boolean }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      window.setTimeout(() => setDone(false), 1800);
      toast.success("Copied");
    } catch {
      toast.error("Could not copy. Select the text and copy it by hand.");
    }
  };
  return (
    <Button type="button" onClick={() => void copy()} {...props}>
      {done ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />} {children}
    </Button>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      {htmlFor ? (
        <Label htmlFor={htmlFor} className="text-body-sm text-muted-foreground">
          {label}
        </Label>
      ) : (
        <p className="text-body-sm text-muted-foreground">{label}</p>
      )}
      {children}
    </div>
  );
}

function SymbolField({ value, onChange }: { value: string; onChange: (s: string) => void }) {
  return (
    <Field label="Index" htmlFor="tool-symbol">
      <NativeSelect id="tool-symbol" value={value} onChange={(e) => onChange(e.target.value)} className="max-w-[240px]">
        {INDEX_SYMBOLS.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </NativeSelect>
    </Field>
  );
}

/** Window-like frame for the right-hand preview. */
function Preview({ title, children }: { title: string; children: ReactNode }) {
  return (
    <figure className="min-w-0 overflow-hidden rounded-tile border border-border bg-card shadow-card">
      <figcaption className="border-b border-border px-3.5 py-2 text-body-sm text-muted-foreground">{title}</figcaption>
      {children}
    </figure>
  );
}

function Split({ children, preview }: { children: ReactNode; preview: ReactNode }) {
  return (
    <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <div className="min-w-0 space-y-5 p-4 sm:p-6">{children}</div>
      <div className="grid min-w-0 items-center border-t border-border bg-muted/40 p-4 sm:p-6 lg:border-l lg:border-t-0">{preview}</div>
    </div>
  );
}

interface PanelProps {
  symbol: string;
  setSymbol: (s: string) => void;
  data?: LocalPreview;
}

function ExcelPanel({ symbol, setSymbol, data }: PanelProps) {
  const [field, setField] = useState<SummaryField>("spot");
  const formula = excelFormula(symbol, field);
  const label = FIELDS.find((f) => f.id === field)?.label ?? field;
  const cell = "border-b border-r border-border px-3 py-2";
  const head = "border-b border-r border-border bg-control-track py-1 text-center text-body-sm font-regular text-muted-foreground";
  return (
    <Split
      preview={
        <Preview title="What you get in Excel">
          <div className="flex items-center gap-2.5 border-b border-border px-3.5 py-2">
            <span className="font-serif text-body italic text-muted-foreground" aria-hidden="true">
              fx
            </span>
            <code className="min-w-0 truncate font-mono text-xs" title={formula}>
              {formula}
            </code>
          </div>
          <table className="w-full table-fixed border-collapse text-body">
            <thead>
              <tr>
                <th className={cn(head, "w-9")}>
                  <span className="sr-only">Row</span>
                </th>
                <th className={head}>A</th>
                <th className={head}>B</th>
              </tr>
            </thead>
            <tbody>
              {FIELDS.map((f, i) => (
                <tr key={f.id}>
                  <th className={head}>{i + 1}</th>
                  <td className={cn(cell, f.id !== field && "text-muted-foreground")}>
                    {f.label}
                  </td>
                  <td className={cn(cell, "text-right font-num tabular-nums", f.id === field ? "font-medium outline outline-2 -outline-offset-1 outline-primary" : "text-muted-foreground")}>{num(data?.summary[f.id], f.dp)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Preview>
      }
    >
      <SymbolField value={symbol} onChange={setSymbol} />
      <Field label="Number to show">
        <div className="flex flex-wrap gap-2">
          {FIELDS.map((f) => (
            <Chip key={f.id} selected={f.id === field} onClick={() => setField(f.id)}>
              {f.label}
            </Chip>
          ))}
        </div>
      </Field>
      <div className="space-y-2.5 pt-1">
        <CopyButton text={formula}>Copy {label} formula</CopyButton>
        <p className="text-body-sm text-muted-foreground">Paste it in any cell. Press Ctrl + Alt + F9 to refresh. Excel for Windows only.</p>
      </div>
    </Split>
  );
}

function ScriptsPanel({ symbol, setSymbol, data }: PanelProps) {
  const [strikes, setStrikes] = useState("10");
  const n = Number(strikes);
  const th = "px-2 py-2 text-right text-body-sm font-regular text-muted-foreground sm:px-3";
  const td = "px-2 py-2.5 text-right font-num tabular-nums sm:px-3";
  return (
    <Split
      preview={
        <Preview title={data ? `${symbol} · ${formatDateIST(data.summary.expiry)} · five strikes of the file` : `${symbol} · option chain`}>
          {data ? (
            <table className="w-full text-body">
              <thead>
                <tr className="border-b border-border">
                  <th className={th}>Call OI</th>
                  <th className={th}>Call</th>
                  <th className={cn(th, "text-center")}>Strike</th>
                  <th className={th}>Put</th>
                  <th className={th}>Put OI</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.strike} className={cn("[&+&]:border-t [&+&]:border-border", r.strike === data.atmStrike && "bg-primary/10")}>
                    <td className={cn(td, "text-muted-foreground")}>{r.ce.oi === null ? DASH : formatOI(r.ce.oi)}</td>
                    <td className={td}>{num(r.ce.ltp, 2)}</td>
                    <td className={cn(td, "text-center font-medium")}>{formatStrike(r.strike)}</td>
                    <td className={td}>{num(r.pe.ltp, 2)}</td>
                    <td className={cn(td, "text-muted-foreground")}>{r.pe.oi === null ? DASH : formatOI(r.pe.oi)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="px-3.5 py-12 text-center text-body text-muted-foreground">The chain appears here once data is available.</p>
          )}
        </Preview>
      }
    >
      <SymbolField value={symbol} onChange={setSymbol} />
      <Field label="Strikes on each side of ATM">
        <ToggleGroup type="single" value={strikes} onValueChange={(v) => v && setStrikes(v)} aria-label="Strikes on each side of ATM">
          {["5", "10", "20", "50"].map((s) => (
            <ToggleGroupItem key={s} value={s} className="min-w-12">
              {s}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Field>
      <div className="space-y-2.5 pt-1">
        <div className="flex flex-wrap gap-2">
          <CopyButton text={pythonSnippet(symbol, n)}>Copy Python code</CopyButton>
          <CopyButton text={chainLink(symbol, n)} variant="outline">
            Copy link
          </CopyButton>
          {data ? (
            <Button asChild variant="outline">
              <a href={chainLink(symbol, n, PROXY_BASE)} target="_blank" rel="noopener noreferrer">
                <Download aria-hidden="true" /> Get CSV
              </a>
            </Button>
          ) : null}
        </div>
        <p className="text-body-sm text-muted-foreground">Each run reads the latest chain with prices, OI, IV and Greeks.</p>
      </div>
    </Split>
  );
}

function Bubble({ mine, children }: { mine?: boolean; children: ReactNode }) {
  return <p className={cn("w-fit max-w-[88%] rounded-[16px] px-3.5 py-2.5 text-body", mine ? "ml-auto bg-primary text-primary-foreground" : "bg-control-track text-foreground")}>{children}</p>;
}

function AssistantPanel({ symbol, setSymbol, data }: PanelProps) {
  const [app, setApp] = useState("code");
  const [folder, setFolder] = useState("");
  const s = data?.summary;
  return (
    <Split
      preview={
        <Preview title="Example, using your current data">
          <div className="space-y-3 p-3.5">
            <Bubble mine>Where is {symbol} against max pain?</Bubble>
            <Bubble>
              {s && s.spot !== null && s.maxPain !== null ? (
                <>
                  {symbol} is at <strong className="font-medium">{num(s.spot, 2)}</strong>. Max pain for {formatDateIST(s.expiry)} is <strong className="font-medium">{num(s.maxPain, 0)}</strong>, {num(Math.abs(s.maxPain - s.spot), 0)} points{" "}
                  {s.maxPain >= s.spot ? "above" : "below"}. PCR is {num(s.pcr, 2)}.
                </>
              ) : (
                "The answer appears here once data is available."
              )}
            </Bubble>
          </div>
        </Preview>
      }
    >
      <Field label="Your app">
        <ToggleGroup type="single" value={app} onValueChange={(v) => v && setApp(v)} aria-label="Your app">
          <ToggleGroupItem value="code">Claude Code</ToggleGroupItem>
          <ToggleGroupItem value="desktop">Claude Desktop, Cursor</ToggleGroupItem>
        </ToggleGroup>
      </Field>
      {app === "desktop" ? (
        <Field label="Folder where Option Hub is installed" htmlFor="tool-folder">
          <Input id="tool-folder" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="C:\Users\you\option-hub" autoComplete="off" spellCheck={false} />
        </Field>
      ) : null}
      <SymbolField value={symbol} onChange={setSymbol} />
      <div className="space-y-2.5 pt-1">
        {app === "code" ? <CopyButton text={claudeCodeCommand()}>Copy setup command</CopyButton> : <CopyButton text={mcpSettings(folder)} disabled={!folder.trim()}>Copy settings</CopyButton>}
        <p className="text-body-sm text-muted-foreground">
          {app === "code" ? "Run it once in the Option Hub folder." : "Paste into the app's MCP settings, then restart the app."} What it reads is sent to that assistant&apos;s provider.
        </p>
      </div>
    </Split>
  );
}

const PANELS = { excel: ExcelPanel, scripts: ScriptsPanel, assistant: AssistantPanel };
const SOURCE: Record<string, string> = { dhan: "Dhan", nse: "NSE" };

export function ConnectTools() {
  const [tool, setTool] = useState<Tool>("excel");
  const [symbol, setSymbol] = useState("NIFTY");
  const q = useQuery({ queryKey: ["local-api-preview", symbol], queryFn: ({ signal }) => fetchLocalPreview(symbol, signal), retry: false, refetchOnWindowFocus: false, staleTime: 15_000 });
  const data = q.isError ? undefined : q.data;
  const Panel = PANELS[tool];

  return (
    <section aria-labelledby="connect-tools-title" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="space-y-1">
          <h2 id="connect-tools-title" className="text-title">
            Use your data anywhere
          </h2>
          <p className="max-w-[60ch] text-body text-muted-foreground">Tools on this computer can read your option data. They cannot place orders or see your keys.</p>
        </div>
        <Button asChild variant="outline" size="sm">
          <a href={GUIDE_URL} target="_blank" rel="noopener noreferrer">
            Full guide <ExternalLink aria-hidden="true" />
          </a>
        </Button>
      </div>

      <div className="grid grid-cols-3 gap-2 sm:gap-3" role="group" aria-label="Tool">
        {TOOLS.map(({ id, title, line, icon: Icon }) => {
          const on = id === tool;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={on}
              onClick={() => setTool(id)}
              className={cn(
                "flex min-w-0 flex-col items-center gap-2 rounded-tile border bg-card p-3 text-center shadow-card transition-[border-color,background-color,box-shadow] duration-fast focus-visible:shadow-focus focus-visible:outline-none sm:flex-row sm:gap-3 sm:p-4 sm:text-left",
                on ? "border-primary ring-1 ring-primary" : "border-border hover:border-separator-strong",
              )}
            >
              <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-[10px] transition-colors duration-fast", on ? "bg-primary text-primary-foreground" : "bg-control-track text-muted-foreground")}>
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block text-body font-medium sm:text-lead">{title}</span>
                <span className="hidden truncate text-body-sm text-muted-foreground sm:block">{line}</span>
              </span>
            </button>
          );
        })}
      </div>

      <Card className="overflow-hidden">
        <Panel symbol={symbol} setSymbol={setSymbol} data={data} />
        <div className="flex min-h-12 items-center gap-2.5 border-t border-border px-4 py-2 text-body-sm sm:px-6">
          <span className={cn("h-2 w-2 shrink-0 rounded-pill", q.isError ? "bg-bearish" : data ? (data.stale ? "bg-warning" : "bg-bullish") : "bg-muted-foreground/50")} aria-hidden="true" />
          <p role="status" className="min-w-0 flex-1 text-muted-foreground">
            {q.isError ? (
              q.error.message
            ) : data ? (
              <>
                <span className="font-medium text-foreground">{data.stale ? "Saved copy" : "Ready"}</span> · data from {SOURCE[data.source] ?? data.source}
                {data.marketOpen ? "" : " · market closed"}
              </>
            ) : (
              "Checking your data…"
            )}
          </p>
          <Button type="button" variant="ghost" size="sm" onClick={() => void q.refetch()} disabled={q.isFetching}>
            <RefreshCw className={cn(q.isFetching && "animate-spin motion-reduce:animate-none")} aria-hidden="true" /> {q.isError ? "Try again" : "Refresh"}
          </Button>
        </div>
      </Card>
    </section>
  );
}
