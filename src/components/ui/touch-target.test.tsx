import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { touchHitArea, touchHitAreaBefore } from "./touch-target";
import { Button } from "./button";
import { buttonVariants } from "./button-variants";
import { toggleVariants } from "./toggle-variants";
import { ToggleGroup, ToggleGroupItem } from "./toggle-group";
import { Tabs, TabsList, TabsTrigger } from "./tabs";
import { Checkbox } from "./checkbox";
import { Switch } from "./switch";
import { Select, SelectTrigger, SelectValue } from "./select";
import { Chip } from "./chip";
import { TooltipProvider } from "./tooltip";
import { InfoTooltip } from "@/components/dashboard/InfoTooltip";
import { MetricTip } from "@/components/strategy/MetricTip";

const COARSE = "[@media(pointer:coarse)]:";
/** Every utility that grows a control on touch screens must sit behind the coarse-pointer media query. */
const touchOnly = (cls: string) =>
  cls
    .split(/\s+/)
    .filter((c) => /(^|:)(after|before):/.test(c) || c.includes("min-h-11") || c.includes("min-w-11"))
    .every((c) => c.startsWith(COARSE));

const hasHitArea = (el: Element) => el.className.includes(`${COARSE}after:inset-y-[min(0px,calc(50%_-_22px))]`);

describe("touch hit areas", () => {
  it("grow only on coarse pointers and never shrink a big control", () => {
    for (const cls of [touchHitArea, touchHitAreaBefore]) {
      expect(touchOnly(cls)).toBe(true);
      expect(cls).toContain("inset-x-[min(0px,calc(50%_-_22px))]");
      // Overlap guard: a control right after another one does not reach left over it.
      expect(cls).toMatch(/\[:is\(a,button\)\+&\]:(after|before):left-0/);
    }
  });

  it("applies to every button size, but not to inline text links", () => {
    for (const size of ["default", "sm", "lg", "icon", "pill"] as const) {
      expect(buttonVariants({ size })).toContain(`${COARSE}after:inset-y-[min(0px,calc(50%_-_22px))]`);
    }
    expect(buttonVariants({ variant: "link" })).toContain(`${COARSE}after:hidden`);
  });

  it("keeps desktop button sizes unchanged", () => {
    expect(buttonVariants({ size: "sm" })).toMatch(/(^|\s)h-7(\s|$)/);
    expect(buttonVariants({ size: "pill" })).toMatch(/(^|\s)h-8(\s|$)/);
    expect(buttonVariants({ size: "icon" })).toMatch(/(^|\s)h-9 w-9(\s|$)/);
    expect(toggleVariants({ size: "sm" })).toMatch(/(^|\s)h-6(\s|$)/);
  });

  it("lets a consumer's absolute position win over the hit area's relative", () => {
    render(<Button className="absolute right-0">Close</Button>);
    const cls = screen.getByRole("button", { name: "Close" }).className.split(/\s+/);
    expect(cls).toContain("absolute");
    expect(cls).not.toContain("relative");
  });

  it("covers toggles, tabs, checkbox, switch, select and chips", () => {
    render(
      <TooltipProvider>
        <ToggleGroup type="single" aria-label="Mode">
          <ToggleGroupItem value="a">A</ToggleGroupItem>
        </ToggleGroup>
        <Tabs defaultValue="one">
          <TabsList aria-label="Sections">
            <TabsTrigger value="one">One</TabsTrigger>
          </TabsList>
        </Tabs>
        <Tabs defaultValue="x">
          <TabsList variant="underline" aria-label="Pages">
            <TabsTrigger value="x">X</TabsTrigger>
          </TabsList>
        </Tabs>
        <Checkbox aria-label="Agree" />
        <Switch aria-label="Live" />
        <Select>
          <SelectTrigger aria-label="Broker">
            <SelectValue placeholder="Pick" />
          </SelectTrigger>
        </Select>
        <Chip>Weekly</Chip>
      </TooltipProvider>,
    );
    const toggle = screen.getByRole("radio", { name: "A" });
    expect(hasHitArea(toggle)).toBe(true);
    expect(toggle.className).toContain(`${COARSE}h-9`);
    expect(toggle.className).toContain(`${COARSE}min-w-11`);
    expect(screen.getByRole("group", { name: "Mode" }).className).toContain(`${COARSE}gap-y-2`);

    // Segmented tabs: a 44px track on touch screens; the hit area uses ::before.
    expect(screen.getByRole("tablist", { name: "Sections" }).className).toContain(`${COARSE}min-h-11`);
    const tab = screen.getByRole("tab", { name: "One" });
    expect(tab.className).toContain(`${COARSE}before:inset-y-[min(0px,calc(50%_-_22px))]`);
    // The underline variant keeps ::after for its indicator.
    const underline = screen.getByRole("tab", { name: "X" });
    expect(underline.className).toContain("after:bg-transparent");
    expect(underline.className).toContain(`${COARSE}before:absolute`);

    expect(hasHitArea(screen.getByRole("checkbox", { name: "Agree" }))).toBe(true);
    expect(hasHitArea(screen.getByRole("switch", { name: "Live" }))).toBe(true);
    expect(hasHitArea(screen.getByRole("combobox", { name: "Broker" }))).toBe(true);
    const chip = screen.getByRole("button", { name: "Weekly" });
    expect(hasHitArea(chip)).toBe(true);
    expect(chip.className).toContain(`${COARSE}h-9`);
  });

  it("covers the shared info buttons", () => {
    render(
      <TooltipProvider>
        <InfoTooltip text="Index levels" label="About Indices" />
        <MetricTip label="Max profit">Best case at expiry.</MetricTip>
      </TooltipProvider>,
    );
    expect(hasHitArea(screen.getByRole("button", { name: "About Indices" }))).toBe(true);
    expect(hasHitArea(screen.getByRole("button", { name: "What is Max profit?" }))).toBe(true);
  });
});
