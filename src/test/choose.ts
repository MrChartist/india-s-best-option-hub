import { fireEvent, screen } from "@testing-library/react";

/** Open a dropdown and pick an option by its visible name. */
export function choose(trigger: HTMLElement, option: string | RegExp) {
  if (trigger.getAttribute("aria-haspopup") === "dialog") fireEvent.click(trigger);
  else fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const el = screen.getByRole("option", { name: option });
  if (trigger.getAttribute("aria-haspopup") === "dialog") fireEvent.click(el);
  else fireEvent.keyDown(el, { key: "Enter" });
}
