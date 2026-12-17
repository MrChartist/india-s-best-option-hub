import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ModeBadge } from "@/components/expiry/ExpiryUi";
import { PageModeContext } from "@/components/expiry/pageMode";
import { PageSampleContext } from "./pageSample";
import { SessionBadge } from "./shared";

// One source tag per page (docs/DESIGN.md): a section repeats the source only when it differs.
describe("section source tags", () => {
  it("drops a Sample session tag when the page header already says Sample data", () => {
    const { unmount } = render(
      <PageSampleContext.Provider value>
        <SessionBadge source="sample" count={10} />
      </PageSampleContext.Provider>,
    );
    expect(screen.queryByText("Sample session")).not.toBeInTheDocument();
    unmount();
    render(
      <PageSampleContext.Provider value={false}>
        <SessionBadge source="sample" count={10} />
      </PageSampleContext.Provider>,
    );
    expect(screen.getByText("Sample session")).toBeInTheDocument();
  });

  it("hides a section ModeBadge that matches the page mode, keeps one that differs", () => {
    render(
      <TooltipProvider>
        <PageModeContext.Provider value="sample">
          <ModeBadge mode="sample" section />
          <ModeBadge mode="recorded" section />
          <ModeBadge mode="sample" />
        </PageModeContext.Provider>
      </TooltipProvider>,
    );
    expect(screen.getAllByText("Sample data")).toHaveLength(1);
    expect(screen.getByText("Recorded")).toBeInTheDocument();
  });
});
