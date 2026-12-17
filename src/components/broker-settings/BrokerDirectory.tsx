import { useMemo, useState } from "react";
import { LayoutGrid, Search, Table2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { BrokerAuthKind, BrokerCredentials, BrokerInfo } from "@/lib/brokerConfig";
import { AUTH_COPY, EMPTY_FILTER, MATRIX_COLUMNS, filterBrokers, type BrokerFilter, type MatrixKey } from "@/lib/brokerDirectory";
import { BrokerCapabilityMatrix } from "./BrokerCapabilityMatrix";
import { BrokerKeysCard } from "./BrokerKeysCard";

const SELECT_CLASS =
  "h-7 w-full rounded-sm bg-control px-2 text-body text-foreground shadow-control focus-visible:shadow-[var(--shadow-control),var(--focus-ring)] focus-visible:outline-none [@media(pointer:coarse)]:h-10";

type View = "matrix" | "cards";

/**
 * Every broker in one place: search and filter, a capability matrix (chain / quotes / live feed /
 * portfolio / orders, from the adapters) and the keys card for each broker. Works down to 375 px:
 * the filters stack, and the matrix scrolls inside its own frame with the broker column pinned.
 */
export function BrokerDirectory({
  brokers,
  saved,
  activeId,
  locked,
}: {
  brokers: BrokerInfo[];
  saved: BrokerCredentials[];
  activeId?: string;
  locked: boolean;
}) {
  const [filter, setFilter] = useState<BrokerFilter>(EMPTY_FILTER);
  const [view, setView] = useState<View>(() => (saved.some((s) => s.brokerId !== "dhan") ? "cards" : "matrix"));
  const savedIds = useMemo(() => new Set(saved.map((s) => s.brokerId)), [saved]);
  const shown = useMemo(() => filterBrokers(brokers, filter, savedIds), [brokers, filter, savedIds]);
  const filtered = filter.query !== "" || filter.auth !== "all" || filter.capability !== "all" || filter.savedOnly;
  const set = (patch: Partial<BrokerFilter>) => setFilter((f) => ({ ...f, ...patch }));

  const openCard = (id: string) => {
    setView("cards");
    // Wait for the cards to render, then move focus to the chosen broker.
    window.setTimeout(() => {
      const el = document.getElementById(`broker-card-${id}`);
      if (typeof el?.scrollIntoView === "function") el.scrollIntoView({ block: "start", behavior: "smooth" });
      el?.focus({ preventScroll: true });
    }, 0);
  };

  return (
    <section aria-labelledby="broker-directory-title" className="space-y-3">
      <div className="space-y-1">
        <h2 id="broker-directory-title" className="text-lead text-foreground">
          All brokers ({brokers.length})
        </h2>
        <p className="text-body-sm text-muted-foreground">
          Option chains, quotes and your portfolio from your own broker, through the local proxy. Set one active to use it for chains; the
          live feed and 1Cliq orders stay on Dhan. Every broker except Dhan is in beta: built from the official API docs and tested against
          recorded samples, not yet verified with a live account.
        </p>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_auto]" role="search" aria-label="Filter brokers">
        <div className="space-y-1">
          <Label htmlFor="broker-search" className="text-body-sm">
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
        <div className="space-y-1">
          <Label htmlFor="broker-auth" className="text-body-sm">
            Sign-in method
          </Label>
          <select id="broker-auth" className={SELECT_CLASS} value={filter.auth} onChange={(e) => set({ auth: e.target.value as BrokerAuthKind | "all" })}>
            <option value="all">Any</option>
            {(Object.keys(AUTH_COPY) as BrokerAuthKind[]).map((k) => (
              <option key={k} value={k}>
                {AUTH_COPY[k].label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="broker-cap" className="text-body-sm">
            Must offer
          </Label>
          <select id="broker-cap" className={SELECT_CLASS} value={filter.capability} onChange={(e) => set({ capability: e.target.value as MatrixKey | "all" })}>
            <option value="all">Anything</option>
            {MATRIX_COLUMNS.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-end gap-2">
          <label htmlFor="broker-saved-only" className="flex h-7 cursor-pointer items-center gap-2 whitespace-nowrap text-body-sm text-foreground [@media(pointer:coarse)]:h-11">
            <input
              id="broker-saved-only"
              type="checkbox"
              className="h-4 w-4 accent-[hsl(var(--primary))]"
              checked={filter.savedOnly}
              onChange={(e) => set({ savedOnly: e.target.checked })}
            />
            Saved only
          </label>
          {filtered && (
            <Button type="button" size="sm" variant="ghost" onClick={() => setFilter(EMPTY_FILTER)}>
              <X aria-hidden /> Clear
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-body-sm text-muted-foreground" aria-live="polite" role="status">
          Showing {shown.length} of {brokers.length} brokers
        </p>
        <div className="flex gap-1" role="group" aria-label="View">
          <Button type="button" size="sm" variant={view === "matrix" ? "default" : "outline"} aria-pressed={view === "matrix"} onClick={() => setView("matrix")}>
            <Table2 aria-hidden /> Capability matrix
          </Button>
          <Button type="button" size="sm" variant={view === "cards" ? "default" : "outline"} aria-pressed={view === "cards"} onClick={() => setView("cards")}>
            <LayoutGrid aria-hidden /> Connect
          </Button>
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="rounded-card border border-dashed border-separator-strong p-4 text-center text-body text-muted-foreground">
          No broker matches these filters.
        </p>
      ) : view === "matrix" ? (
        <BrokerCapabilityMatrix brokers={shown} onSelect={openCard} />
      ) : (
        <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
          {shown.some((b) => b.id === "dhan") && (
            <p className="rounded-card bg-control-track p-3 text-body-sm text-muted-foreground md:col-span-2 xl:col-span-3">
              Dhan&apos;s keys are in the Dhan card at the top of this page.
            </p>
          )}
          {shown.filter((b) => b.id !== "dhan").map((b) => (
            <div key={b.id} id={`broker-card-${b.id}`} tabIndex={-1} className="min-w-0 scroll-mt-20 rounded-card focus-visible:shadow-focus focus-visible:outline-none">
              <BrokerKeysCard broker={b} saved={saved.find((s) => s.brokerId === b.id)} isActive={activeId === b.id} disabled={locked} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
