import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { HelpTip } from "./help-tip";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./tooltip";

describe("HelpTip", () => {
  it("opens on click (the only way to read it on a phone) and closes with Escape", async () => {
    render(<TooltipProvider><HelpTip label="About PCR" text="Put-call ratio" /></TooltipProvider>);
    fireEvent.click(screen.getByRole("button", { name: "About PCR" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Put-call ratio");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("does not stay open after clicking a button that has its own action", () => {
    render(
      <TooltipProvider>
        <Tooltip><TooltipTrigger>Refresh</TooltipTrigger><TooltipContent>Refresh now</TooltipContent></Tooltip>
      </TooltipProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
