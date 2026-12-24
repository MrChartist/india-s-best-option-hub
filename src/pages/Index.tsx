/**
 * Market dashboard: several named boards of widgets the user arranges. Each widget loads lazily,
 * sits in its own error boundary and mounts only when it nears the viewport. The first board is
 * "Market overview" (the dashboard as it was before boards), or the user's migrated workspaces.
 * Without the proxy, widgets fall back to labelled sample data, named once in a board note; whole
 * sections still unavailable are listed in the "Needs live data" strip below the board.
 */
import { useCallback, useEffect, useMemo, useReducer, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, LayoutDashboard, Pencil, Plus } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { formatDateIST, nowIST } from "@/lib/options";
import { widgetDef, type SectionId, type WidgetType } from "@/lib/dashboards";

import { WelcomeBanner } from "@/components/dashboard/WelcomeBanner";
import { QuickTradeActions } from "@/components/dashboard/QuickTradeActions";
import { useMarketBrief } from "@/components/dashboard/useMarketBrief";
import { DataSourcesBar } from "@/components/dashboard/DataSourcesBar";
import { DataStatus } from "@/components/dashboard/DataState";
import { NeedsLiveStrip } from "@/components/dashboard/NeedsLiveStrip";
import { OnboardingTour } from "@/components/dashboard/OnboardingTour";
import { WidgetBoundary } from "@/components/dashboard/WidgetBoundary";
import { DensityContext } from "@/components/dashboard/density";
import { useNow } from "@/components/dashboard/useNow";
import { useDashFno, useDashIndices } from "@/components/dashboard/useDashboardData";
import { collectLiveGaps, partitionSections } from "@/components/dashboard/liveGaps";
import { loadTour, saveTour, tourReducer } from "@/components/dashboard/onboarding";
import { WELCOME_DISMISS_KEY, readFlag, writeFlag } from "@/components/dashboard/dashboardModel";

import { AddWidgetSheet } from "@/components/dashboard-builder/AddWidgetSheet";
import { BoardGrid } from "@/components/dashboard-builder/BoardGrid";
import { BoardMenu } from "@/components/dashboard-builder/BoardMenu";
import { BoardSourceNote, UndoBar } from "@/components/dashboard-builder/BoardNotes";
import { BoardTabs } from "@/components/dashboard-builder/BoardTabs";
import { ImportBoardDialog, NameDialog, NewBoardDialog } from "@/components/dashboard-builder/BoardDialogs";
import { SampleReportContext, type ReportSample } from "@/components/dashboard-builder/context";
import { BOARD_PANEL_ID, boardTabId } from "@/components/dashboard-builder/ids";
import { useBoardController } from "@/components/dashboard-builder/useBoardController";
import { useBreakpoint } from "@/components/dashboard-builder/useViewport";

const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Section widgets whose data finished loading with nothing to show, even after the sample fallback. */
function useEmptySections(): Set<WidgetType> {
  const idx = useDashIndices();
  const fno = useDashFno();
  const noIndices = !idx.isLoading && idx.data.data.length === 0;
  const noStocks = !fno.isLoading && (fno.data?.allStocks.length ?? 0) === 0;
  return useMemo(() => {
    const s = new Set<WidgetType>();
    if (noIndices) s.add("indices").add("futures");
    if (noStocks) s.add("movers").add("active");
    return s;
  }, [noIndices, noStocks]);
}

/**
 * Widgets that say they show sample data. Keys are "<widget id>:<reporter>" (one widget can have
 * several reporting parts); titles come back in board order, once each.
 */
function useSampleRegistry(order: readonly { id: string }[]): [string[], ReportSample] {
  const [map, setMap] = useState<Record<string, string>>({});
  const report = useCallback<ReportSample>((id, title, sample) => {
    setMap((prev) => {
      if (sample ? prev[id] === title : !(id in prev)) return prev;
      const next = { ...prev };
      if (sample) next[id] = title;
      else delete next[id];
      return next;
    });
  }, []);
  const titles = useMemo(() => {
    const rank = new Map(order.map((w, i) => [w.id, i]));
    const at = (key: string) => rank.get(key.slice(0, key.indexOf(":"))) ?? Number.MAX_SAFE_INTEGER;
    const keys = Object.keys(map).sort((a, b) => at(a) - at(b));
    return Array.from(new Set(keys.map((k) => map[k])));
  }, [map, order]);
  return [titles, report];
}

function DashboardDate() {
  const ist = nowIST(useNow(60_000));
  return (
    <time dateTime={ist.date} className="text-muted-foreground">
      {WEEKDAY[ist.weekday]}, {formatDateIST(ist.date)}
    </time>
  );
}

export default function Index() {
  useDocumentTitle("Dashboard");
  const qc = useQueryClient();
  const bp = useBreakpoint();
  const phone = bp === "phone";

  const [showContext, setShowContext] = useState(() => !readFlag(WELCOME_DISMISS_KEY));
  const [tour, dispatchTour] = useReducer(tourReducer, undefined, () => loadTour());
  useEffect(() => saveTour(tour), [tour]);
  const onShowContext = useCallback((v: boolean) => {
    setShowContext(v);
    writeFlag(WELCOME_DISMISS_KEY, !v);
  }, []);
  const onRestartTour = useCallback(() => dispatchTour({ type: "restart" }), []);

  const c = useBoardController({ showContext, onShowContext, onRestartTour });
  const { board, editing } = c;
  const [sampleTitles, reportSample] = useSampleRegistry(board.widgets);

  const emptySet = useEmptySections();
  const visibleSections = useMemo(() => board.widgets.filter((w) => !w.hidden && widgetDef(w.type).section).map((w) => w.type as SectionId), [board.widgets]);
  const { empty } = partitionSections(visibleSections, emptySet as ReadonlySet<SectionId>);
  const shownCount = board.widgets.filter((w) => !w.hidden && !emptySet.has(w.type)).length;

  const brief = useMarketBrief();
  const idx = useDashIndices();
  const fno = useDashFno();
  const offline = idx.isSample || fno.isSample || brief.chainIsSample;
  const gaps = useMemo(() => {
    const emptySections = Array.from(new Set(empty)).map((id) => ({ id, title: widgetDef(id).title }));
    if (!offline) return collectLiveGaps({ gift: true, pcrPrev: true, maxPainPrev: true, emptySections });
    const list = collectLiveGaps({ gift: brief.giftAvailable, pcrPrev: brief.hasPrevPcr, maxPainPrev: brief.hasPrevMaxPain, emptySections });
    for (const item of brief.items) {
      if (!item.available && !list.some((g) => g.label === item.label)) list.push({ key: `brief:${item.key}`, label: item.label, to: item.to });
    }
    return list;
  }, [empty, offline, brief.giftAvailable, brief.hasPrevPcr, brief.hasPrevMaxPain, brief.items]);

  const onRecovered = useCallback(() => void qc.invalidateQueries(), [qc]);
  const boardIndex = c.state.boards.findIndex((b) => b.id === board.id);
  const startAdding = () => {
    c.setEditing(true);
    c.setAddOpen(true);
  };

  return (
    <DensityContext.Provider value={board.density}>
      <SampleReportContext.Provider value={reportSample}>
        <div className={board.density === "compact" ? "space-y-2" : "space-y-3"} data-density={board.density}>
          <PageHeader
            variant="compact"
            icon={LayoutDashboard}
            title="Market dashboard"
            description="Indices, positioning and volatility at a glance; select any card to open its page. Times are IST."
            source={
              <>
                {sampleTitles.length > 0 ? <DataStatus status="sample" reason="Some widgets on this board show illustrative numbers because live feeds are not reachable." /> : null}
                <DashboardDate />
              </>
            }
            actions={phone ? undefined : <DataSourcesBar />}
          />

          <BoardTabs state={c.state} phone={phone} onSwitch={c.onSwitch} onMove={c.onMoveBoard} onNew={() => c.setNewOpen(true)}>
            {editing ? (
              <>
                <Button type="button" variant="outline" onClick={() => c.setAddOpen(true)}>
                  <Plus aria-hidden="true" /> Add widget
                </Button>
                <Button type="button" onClick={() => c.setEditing(false)}>
                  <Check aria-hidden="true" /> Done
                </Button>
              </>
            ) : (
              <>
              {phone ? <DataSourcesBar /> : null}
              <Button type="button" variant="outline" onClick={() => c.setEditing(true)}>
                <Pencil aria-hidden="true" /> <span className="max-sm:sr-only">Edit board</span>
              </Button>
              </>
            )}
            <BoardMenu name={board.name} density={board.density} index={boardIndex} count={c.state.boards.length} showContext={showContext} saved={c.saved} actions={c.actions} />
          </BoardTabs>

          {editing ? (
            <p className="text-body-sm text-muted-foreground" role="note">
              {phone
                ? "Editing “" + board.name + "”. Use the arrows to reorder and the size menu to resize. Changes save as you go."
                : "Editing “" + board.name + "”. Drag a handle, or focus it and press Space then the arrow keys, to reorder. Changes save as you go."}
            </p>
          ) : null}

          {!tour.done && !editing ? (
            <WidgetBoundary name="Getting started tour">
              <OnboardingTour state={tour} dispatch={dispatchTour} />
            </WidgetBoundary>
          ) : null}

          {showContext && !editing ? (
            <WidgetBoundary name="Market context">
              <WelcomeBanner onDismiss={() => onShowContext(false)} />
            </WidgetBoundary>
          ) : null}

          {!editing ? <QuickTradeActions /> : null}

          <div id={BOARD_PANEL_ID} role={phone ? undefined : "tabpanel"} aria-labelledby={phone ? undefined : boardTabId(board.id)}>
            {shownCount === 0 && !editing ? (
              <div className="rounded-card border border-dashed border-separator-strong bg-card p-4 text-center">
                <p className="text-body font-medium">{board.widgets.length === 0 ? "This board is empty." : "Every widget on this board is hidden or waiting for live data."}</p>
                <p className="mt-1 text-body-sm text-muted-foreground">Add widgets from the library, or start a new board from a template.</p>
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  <Button type="button" onClick={startAdding}>
                    <Plus aria-hidden="true" /> Add widgets
                  </Button>
                  <Button type="button" variant="outline" onClick={() => c.setNewOpen(true)} disabled={c.atLimit}>
                    New board from a template
                  </Button>
                </div>
              </div>
            ) : (
              <BoardGrid board={board} editing={editing} hideTypes={emptySet} onAction={c.onAction} onReorder={c.onReorder} highlightId={c.highlightId} />
            )}
          </div>

          <BoardSourceNote titles={sampleTitles} />
          <NeedsLiveStrip gaps={gaps} onRecovered={onRecovered} />

          <p className="pt-3 text-center text-body-sm text-muted-foreground">
            Data for education and research. Not investment advice. Lot sizes and MCX dates should be verified with the exchange.
          </p>
        </div>

        <AddWidgetSheet open={c.addOpen} onOpenChange={c.setAddOpen} board={board} side={phone ? "bottom" : "right"} onAdd={c.onAddWidget} onShow={c.onShowWidget} />
        <NewBoardDialog open={c.newOpen} onOpenChange={c.setNewOpen} onCreate={c.onCreate} atLimit={c.atLimit} />
        <NameDialog open={c.renameOpen} onOpenChange={c.setRenameOpen} title="Rename board" initial={board.name} onSave={c.onRename} />
        <ImportBoardDialog open={c.importOpen} onOpenChange={c.onImportOpenChange} shared={c.shared?.board ?? null} sharedError={c.shared?.error ?? null} onImport={c.onImport} atLimit={c.atLimit} />
        <UndoBar entry={c.undo} onUndo={c.runUndo} onDismiss={c.dismissUndo} />
      </SampleReportContext.Provider>
    </DensityContext.Provider>
  );
}
