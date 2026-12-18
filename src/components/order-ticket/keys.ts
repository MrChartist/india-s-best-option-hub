import type { KeyboardEvent } from "react";

/** Is this key event typing into a field (so single-letter shortcuts must not fire)? */
export function isTypingEvent(e: { target: EventTarget | null }): boolean {
  const el = e.target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag !== "INPUT") return false;
  const type = (el as HTMLInputElement).type;
  return !["button", "checkbox", "radio", "submit", "reset", "range"].includes(type);
}

/**
 * Container key handler for the ticket's shortcuts: B buys, S sells. Ignored while typing and with
 * modifier keys, so it never steals a field's input or a browser shortcut.
 */
export function sideKeyHandler(onSide: (s: "BUY" | "SELL") => void) {
  return (e: KeyboardEvent<HTMLElement>) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTypingEvent(e)) return;
    const k = e.key.toLowerCase();
    if (k === "b") {
      e.preventDefault();
      onSide("BUY");
    } else if (k === "s") {
      e.preventDefault();
      onSide("SELL");
    }
  };
}
