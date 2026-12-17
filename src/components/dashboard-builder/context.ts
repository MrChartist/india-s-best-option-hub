/**
 * Contexts shared by the board and its widgets: which widget is rendering (for messages), and a
 * channel through which widgets say they are showing sample data, so the board can show one quiet
 * source note instead of a Sample tag on every tile (docs/DESIGN.md, "Honesty about data").
 */
import { createContext, useContext, useEffect } from "react";

export interface WidgetMeta {
  id: string;
  title: string;
}

export const WidgetMetaContext = createContext<WidgetMeta>({ id: "", title: "" });

export type ReportSample = (id: string, title: string, sample: boolean) => void;
export const SampleReportContext = createContext<ReportSample>(() => undefined);

/** Tell the board whether this widget currently shows sample (illustrative) numbers. */
export function useReportSample(sample: boolean): void {
  const report = useContext(SampleReportContext);
  const { id, title } = useContext(WidgetMetaContext);
  useEffect(() => {
    if (!id) return;
    report(id, title, sample);
    return () => report(id, title, false);
  }, [report, id, title, sample]);
}
