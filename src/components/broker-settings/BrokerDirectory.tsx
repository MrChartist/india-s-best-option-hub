import { useMemo, useState, type CSSProperties } from "react";
import { ChevronRight, LayoutGrid, Search, SlidersHorizontal, Table2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { HelpTip } from "@/components/ui/help-tip";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { BrokerAuthKind, BrokerCredentials, BrokerInfo } from "@/lib/brokerConfig";
import { AUTH_COPY, EMPTY_FILTER, MATRIX_COLUMNS, filterBrokers, type BrokerFilter, type MatrixKey } from "@/lib/brokerDirectory";
import { cn } from "@/lib/utils";
import { brokerColor, brokerNameParts } from "@/lib/brokerBrand";
import { BrokerLogo } from "./BrokerLogo";
import { BrokerCapabilityMatrix } from "./BrokerCapabilityMatrix";
import { BrokerKeysCard } from "./BrokerKeysCard";

type View = "grid" | "matrix";

/**
 * Every broker in one place: search and filter, a grid of tiles that each open the broker's keys, and
 * a comparison table (from the adapters). The table scrolls inside its own frame on phones.
 */
export function BrokerDirectory({
  brokers,
  saved,
  activeId,
  locked,
  onOpenDhan,
}: {
  brokers: BrokerInfo[];
  saved: BrokerCredentials[];
  activeId?: string;
  locked: boolean;
  /** Dhan has its own card on the Connection tab. */
  onOpenDhan: () => void;
}) {
  const [filter, setFilter] = useState<BrokerFilter>(EMPTY_FILTER);
  const [view, setView] = useState<View>("grid");
  const [more, setMore] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const savedIds = useMemo(() => new Set(saved.map((s) => s.brokerId)), [saved]);
  const shown = useMemo(() => filterBrokers(brokers, filter, savedIds).sort((a, b) => Number(savedIds.has(b.id)) - Number(savedIds.has(a.id))), [brokers, filter, savedIds]);
  const extra = Number(filter.auth !== "all") + Number(filter.capability !== "all") + Number(filter.savedOnly);
  const filtered = filter.query !== "" || filter.auth !== "all" || filter.capability !== "all" || filter.savedOnly;
  const set = (patch: Partial<BrokerFilter>) => setFilter((f) => ({ ...f, ...patch }));

  const openBroker = (id: string) => (id === "dhan" ? onOpenDhan() : setOpenId(id));
  const current = brokers.find((b) => b.id === openId);

  return (
    <section aria-labelledby="broker-directory-title" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <h2 id="broker-directory-title" className="text-title">
            All brokers ({brokers.length})
          </h2>
          <HelpTip label="About these brokers" text="Pick yours to add its keys. Dhan is checked with a live account; the others are in beta, tested on recorded samples only." />
        </div>
        <ToggleGroup type="single" size="sm" value={view} onValueChange={(v) => v && setView(v as View)} aria-label="View">
          <ToggleGroupItem value="grid">
            <LayoutGrid className="mr-1.5 h-3.5 w-3.5 max-sm:hidden" aria-hidden /> Brokers
          </ToggleGroupItem>
          <ToggleGroupItem value="matrix">
            <Table2 className="mr-1.5 h-3.5 w-3.5 max-sm:hidden" aria-hidden /> Compare
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {/* Phones: one row, search and a Filters button that opens the rest. */}
      <div className="grid grid-cols-[1fr_auto] gap-2 lg:grid-cols-[2fr_1fr_1fr_auto]" role="search" aria-label="Filter brokers">
        <div className="lg:space-y-1">
          <Label htmlFor="broker-search" className="text-body-sm max-lg:sr-only">
            Search
          </Label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              id="broker-search"
              type="search"
              placeholder="Name, feature or capability, e.g. depth"
              value={filter.query}
              onChange={(e) => set({ query: e.target.value })}
              className="pl-8"
            />
          </div>
        </div>
        <Button type="button" variant="outline" className="lg:hidden" aria-expanded={more} aria-controls="broker-more-filters" onClick={() => setMore((m) => !m)}>
          <SlidersHorizontal aria-hidden /> Filters
          {extra > 0 ? <span className="font-num tabular-nums">({extra})</span> : null}
        </Button>
        <div id="broker-more-filters" className={cn("col-span-2 grid gap-2 sm:grid-cols-[1fr_1fr_auto] lg:contents", !more && "max-lg:hidden")}>
        <div className="space-y-1">
          <Label htmlFor="broker-auth" className="text-body-sm">
            Sign-in method
          </Label>
          <NativeSelect id="broker-auth" value={filter.auth} onChange={(e) => set({ auth: e.target.value as BrokerAuthKind | "all" })}>
            <option value="all">Any</option>
            {(Object.keys(AUTH_COPY) as BrokerAuthKind[]).map((k) => (
              <option key={k} value={k}>
                {AUTH_COPY[k].label}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1">
          <Label htmlFor="broker-cap" className="text-body-sm">
            Must offer
          </Label>
          <NativeSelect id="broker-cap" value={filter.capability} onChange={(e) => set({ capability: e.target.value as MatrixKey | "all" })}>
            <option value="all">Anything</option>
            {MATRIX_COLUMNS.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex items-end gap-2">
          <label htmlFor="broker-saved-only" className="flex h-9 cursor-pointer items-center gap-2 whitespace-nowrap text-body-sm text-foreground [@media(pointer:coarse)]:h-11">
            <input
              id="broker-saved-only"
              type="checkbox"
              className="h-4 w-4 accent-[hsl(var(--primary))]"
              checked={filter.savedOnly}
              onChange={(e) => set({ savedOnly: e.target.checked })}
            />
            Saved only
          </label>
        </div>
        </div>
      </div>

      {/* The heading already gives the total, so the count shows only once a filter is on. */}
      <div className={cn("flex items-center justify-between gap-2", !filtered && "sr-only")}>
        <p className="text-body-sm text-muted-foreground" aria-live="polite" role="status">
          Showing {shown.length} of {brokers.length} brokers
        </p>
        {filtered && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setFilter(EMPTY_FILTER)}>
            <X aria-hidden /> Clear
          </Button>
        )}
      </div>

      {shown.length === 0 ? (
        <p className="rounded-card border border-dashed border-separator-strong p-4 text-center text-body text-muted-foreground">
          No broker matches these filters.
        </p>
      ) : view === "matrix" ? (
        <BrokerCapabilityMatrix brokers={shown} onSelect={openBroker} />
      ) : (
        <ul className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((b) => {
            const [name, product] = brokerNameParts(b.name);
            return (
              <li key={b.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => openBroker(b.id)}
                  style={{ "--brand-tile": brokerColor(b.id) } as CSSProperties}
                  className="group flex h-full w-full items-center gap-3 rounded-tile border border-border bg-card bg-[linear-gradient(100deg,hsl(var(--brand-tile)/0.16),hsl(var(--brand-tile)/0.03)_65%)] p-3 text-left shadow-card transition-[border-color,transform] duration-fast hover:border-[hsl(var(--brand-tile)/0.7)] active:scale-[0.99] motion-reduce:transform-none focus-visible:shadow-focus focus-visible:outline-none"
                >
                  <BrokerLogo broker={b} className="h-11 w-11" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-lead">{name}</span>
                    <span className="block truncate text-body-sm text-muted-foreground">
                      {product ? `${product} · ` : ""}
                      {AUTH_COPY[b.authKind].label}
                    </span>
                  </span>
                  {savedIds.has(b.id) ? <Badge variant={activeId === b.id ? "default" : "neutral"}>{activeId === b.id ? "Active" : "Saved"}</Badge> : b.verified ? <Badge variant="bullish">Verified</Badge> : b.capabilities.includes("feed") ? <Badge variant="info">Live feed</Badge> : null}
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-fast group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <Dialog open={!!current} onOpenChange={(o) => !o && setOpenId(null)}>
        {current ? (
          <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
            <DialogTitle className="sr-only">Connect {current.name}</DialogTitle>
            <DialogDescription className="sr-only">Keys and session for {current.name}</DialogDescription>
            <div id={`broker-card-${current.id}`} className="min-w-0 pt-5 [overflow-wrap:anywhere]">
              <BrokerKeysCard broker={current} saved={saved.find((s) => s.brokerId === current.id)} isActive={activeId === current.id} disabled={locked} plain />
            </div>
          </DialogContent>
        ) : null}
      </Dialog>
    </section>
  );
}
