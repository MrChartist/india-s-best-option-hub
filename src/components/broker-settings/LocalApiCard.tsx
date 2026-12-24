/**
 * "Use this data in other tools" (Broker settings): copy-ready setup for Excel, scripts and AI
 * assistants, all reading the Node proxy's read-only local data API (/api/v1). Guide: docs/LOCAL-API.md
 */
import { useState } from "react";
import { Copy, ExternalLink, FileSpreadsheet, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PROXY_BASE, buildProxyUrl } from "@/lib/api/proxyClient";

const GUIDE_URL = "https://github.com/MrChartist/india-s-best-option-hub/blob/main/docs/LOCAL-API.md";

/** Excel and assistants do not always resolve "localhost" to the IPv4 address the proxy listens on. */
const TOOL_BASE = PROXY_BASE.replace("//localhost", "//127.0.0.1");

const SNIPPETS = [
  {
    id: "excel",
    title: "Excel for Windows",
    help: "Paste into a cell for the live NIFTY spot price.",
    text: `=NUMBERVALUE(WEBSERVICE("${TOOL_BASE}/api/v1/value?symbol=NIFTY&field=spot"),".")`,
  },
  {
    id: "csv",
    title: "Scripts and spreadsheets (CSV)",
    help: "The nearest NIFTY chain, 10 strikes each side of ATM.",
    text: `${TOOL_BASE}/api/v1/option-chain?symbol=NIFTY&strikes=10&format=csv`,
  },
  {
    id: "assistant",
    title: "AI assistant (Claude Code)",
    help: "Run in the Option Hub folder. The assistant can read data but cannot place orders.",
    text: `claude mcp add option-hub -e OPTION_HUB_URL=${TOOL_BASE} -- node "$PWD/server/tools/mcp.mjs"`,
  },
];

type Test = { ok: boolean; text: string } | null;

export function LocalApiCard() {
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<Test>(null);

  const copy = async (title: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${title}: copied`);
    } catch {
      toast.error("Could not copy. Select the text and copy it by hand.");
    }
  };

  const onTest = async () => {
    setBusy(true);
    try {
      const res = await fetch(buildProxyUrl("/api/v1/summary", { symbol: "NIFTY" }), { signal: AbortSignal.timeout(30_000) });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.data) {
        const note = body.meta?.stale ? " (saved copy)" : body.meta?.marketOpen ? "" : " (market closed)";
        setTest({ ok: true, text: `NIFTY ${body.data.spot}, PCR ${body.data.pcr ?? "—"}, from ${body.meta?.source ?? "the proxy"}${note}` });
      } else {
        // The desktop app's built-in proxy has no /api/v1 route yet.
        setTest({ ok: false, text: body?.reason ?? "This proxy has no local data API. It works with the browser version of Option Hub, not the desktop app yet." });
      }
    } catch {
      setTest({ ok: false, text: "The Option Hub proxy is not running on this computer." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex flex-wrap items-center gap-2">
          <FileSpreadsheet className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Use this data in other tools
          <Badge variant="neutral">Read only</Badge>
        </CardTitle>
        <CardDescription>Excel, your own scripts and AI assistants on this computer can read the same option data. They cannot see your keys or place orders.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {SNIPPETS.map((s) => (
          <div key={s.id} className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-body-sm font-medium">{s.title}</p>
                <p className="text-body-sm text-muted-foreground">{s.help}</p>
              </div>
              <Button type="button" variant="outline" size="sm" className="shrink-0" aria-label={`Copy ${s.title}`} onClick={() => void copy(s.title, s.text)}>
                <Copy className="h-4 w-4" aria-hidden="true" /> Copy
              </Button>
            </div>
            <code className="block break-all rounded-control bg-muted px-3 py-2 font-mono text-xs">{s.text}</code>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" onClick={() => void onTest()} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null} Test it
          </Button>
          <Button asChild variant="ghost" size="sm">
            <a href={GUIDE_URL} target="_blank" rel="noopener noreferrer">
              Guide <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          </Button>
          <p role="status" className={`text-body-sm ${test && !test.ok ? "text-destructive" : "text-muted-foreground"}`}>
            {test?.text ?? ""}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
