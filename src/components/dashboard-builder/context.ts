/**
 * Contexts shared by the board and its widgets: which widget is rendering (for messages), and a
 * channel through which widgets say they are showing sample data, so the board can show one quiet
 * source note instead of a Sample tag on every tile (docs/DESIGN.md, "Honesty about data").
 */
import { createContext, useContext, useEffect, useId } from "react";

export interface WidgetMeta {
  id: string;
  title: string;
}

export const WidgetMetaContext = createContext<WidgetMeta>({ id: "", title: "" });

export type ReportSample = (id: string, title: string, sample: boolean) => void;
export const SampleReportContext = createContext<ReportSample>(() => undefined);

/** True while rendering inside a board widget (the board names sample data once, in its note). */
export function useInBoardWidget(): boolean {
  return useContext(WidgetMetaContext).id !== "";
}

/**
 * Tell the board whether this widget currently shows sample (illustrative) numbers. Several parts
 * of one widget may report; each call has its own key, so the widget stays listed while any part
 * still shows sample data.
 */
export function useReportSample(sample: boolean): void {
  const report = useContext(SampleReportContext);
  const { id, title } = useContext(WidgetMetaContext);
  const key = useId();
  useEffect(() => {
    if (!id) return;
    report(`${id}:${key}`, title, sample);
    return () => report(`${id}:${key}`, title, false);
  }, [report, id, key, title, sample]);
}
