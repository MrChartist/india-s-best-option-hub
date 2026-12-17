import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Annotation, RoundTrip } from "@/lib/journal";
import { TradesTable } from "./TradesTable";

const trip: RoundTrip = {
  id: "t1",
  underlying: "NIFTY",
  expiry: "2026-11-24",
  strike: 25000,
  type: "CE",
  source: "paper",
  direction: "LONG",
  qty: 75,
  entryDate: "2026-11-10",
  entryTs: null,
  exitDate: "2026-11-12",
  exitTs: null,
  entryPrice: 100,
  exitPrice: 120,
  gross: 1500,
  charges: 40,
  net: 1460,
  dte: 14,
  assumedExpiry: false,
  settled: false,
  strategy: "Long call",
  groupId: "g1",
};

describe("TradesTable note dialog", () => {
  it("keeps what the user is typing when the notes reload with an equal but new object", () => {
    const notes = (): Record<string, Annotation> => ({ t1: { tags: ["plan"], note: "saved" } });
    const onAnnotate = vi.fn();
    const { rerender } = render(<TradesTable trips={[trip]} notes={notes()} onAnnotate={onAnnotate} />);
    fireEvent.click(screen.getByRole("button", { name: /Tags and notes for/ }));
    const note = screen.getByLabelText("Note") as HTMLTextAreaElement;
    expect(note.value).toBe("saved");
    fireEvent.change(note, { target: { value: "half-typed thought" } });
    // A storage event elsewhere reloads the journal: same content, new objects.
    rerender(<TradesTable trips={[{ ...trip }]} notes={notes()} onAnnotate={onAnnotate} />);
    expect((screen.getByLabelText("Note") as HTMLTextAreaElement).value).toBe("half-typed thought");
    expect((screen.getByLabelText("Tags (comma separated)") as HTMLInputElement).value).toBe("plan");
  });

  it("loads the saved note each time a trip's dialog opens", () => {
    const { rerender } = render(<TradesTable trips={[trip]} notes={{}} onAnnotate={vi.fn()} />);
    rerender(<TradesTable trips={[trip]} notes={{ t1: { tags: [], note: "later note" } }} onAnnotate={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Tags and notes for/ }));
    expect((screen.getByLabelText("Note") as HTMLTextAreaElement).value).toBe("later note");
  });
});

describe("TradesTable at phone width", () => {
  it("renders a card list instead of the wide table, expanding on tap", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 375 });
    try {
      render(<TradesTable trips={[trip]} notes={{}} onAnnotate={vi.fn()} />);
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
      const card = screen.getByRole("button", { expanded: false });
      expect(card).toHaveTextContent("NIFTY 25,000 CE · Long");
      fireEvent.click(card);
      expect(screen.getByText("100.00 → 120.00")).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1024 });
    }
  });
});
