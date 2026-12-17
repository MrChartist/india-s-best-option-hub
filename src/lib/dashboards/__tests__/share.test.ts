import { describe, expect, it } from "vitest";
import {
  BOARD_EXPORT_KIND,
  boardShareUrl,
  createWidget,
  decodeBoardShare,
  exportBoard,
  fromBase64Url,
  importBoard,
  shareCodeFromHash,
  toBase64Url,
  type Board,
} from "@/lib/dashboards";
import { DEFAULT_LAYOUT } from "@/components/dashboard/dashboardModel";

const board: Board = {
  id: "src",
  name: "Expiry day ₹",
  density: "compact",
  widgets: [
    createWidget("straddle", { id: "s1", settings: { symbol: "BANKNIFTY" } }),
    createWidget("note", { id: "n1", size: "L", height: "short", title: "Plan", settings: { text: "Sell 52,000 CE above VWAP — नोट" } }),
    createWidget("indices", { id: "i1", hidden: true }),
  ],
};

describe("export and import", () => {
  it("round-trips a board with a fresh id", () => {
    const text = exportBoard(board, new Date("2026-12-17T04:00:00Z"));
    expect(JSON.parse(text)).toMatchObject({ kind: BOARD_EXPORT_KIND, version: 2, exportedAt: "2026-12-17T04:00:00.000Z" });
    const r = importBoard(text, "new");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.board.id).toBe("new");
    expect(r.board.name).toBe(board.name);
    expect(r.board.density).toBe("compact");
    expect(r.board.widgets.map(({ id: _id, ...w }) => w)).toEqual(board.widgets.map(({ id: _id, ...w }) => w));
    expect(r.board.widgets.every((w) => w.id.startsWith("new-"))).toBe(true);
  });

  it("accepts a workspace export from the previous release", () => {
    const legacy = JSON.stringify({ kind: "mr-chartist/dashboard-workspaces", version: 1, workspaces: [{ name: "Old", layout: { order: ["expiry", ...DEFAULT_LAYOUT.order.filter((x) => x !== "expiry")], hidden: [], density: "compact" } }] });
    const r = importBoard(legacy);
    expect(r.ok && r.board.name).toBe("Old");
    expect(r.ok && r.board.widgets[0].type).toBe("expiry");
    expect(r.ok && r.board.widgets).toHaveLength(DEFAULT_LAYOUT.order.length);
  });

  it("rejects malformed input with a plain message", () => {
    for (const text of ["", "{", "[]", "42", '"x"', "{}", '{"board":{"name":"x"}}', '{"widgets":[{"type":"nope"}]}', '{"kind":"option-hub/board","board":{"widgets":[1,2]}}', "x".repeat(300_000)]) {
      const r = importBoard(text);
      expect(r.ok, text.slice(0, 40)).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/^[A-Z]/);
    }
  });
});

describe("share links", () => {
  it("encodes base64url and decodes Unicode exactly", () => {
    const s = "Hello ₹ नमस्ते ~~~???>>>";
    const code = toBase64Url(s);
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(fromBase64Url(code)).toBe(s);
    expect(fromBase64Url("not base64!")).toBeNull();
  });

  it("round-trips a board through the URL hash", () => {
    const r = boardShareUrl(board, "https://example.test/app/#old");
    expect(r.ok).toBe(true);
    expect(r.url).toMatch(/^https:\/\/example\.test\/app\/#board=[A-Za-z0-9_-]+$/);
    const code = shareCodeFromHash(new URL(r.url!).hash);
    expect(code).not.toBeNull();
    const back = decodeBoardShare(code!, "shared");
    expect(back.ok).toBe(true);
    if (back.ok) {
      expect(back.board.name).toBe(board.name);
      expect(back.board.widgets.map((w) => w.type)).toEqual(["straddle", "note", "indices"]);
      expect(back.board.widgets[1].settings.text).toBe(board.widgets[1].settings.text);
    }
  });

  it("rejects damaged or hostile links", () => {
    expect(shareCodeFromHash("#other=1")).toBeNull();
    expect(shareCodeFromHash("#board=")).toBeNull();
    expect(shareCodeFromHash("#x=1&board=abc")).toBe("abc");
    expect(decodeBoardShare("").ok).toBe(false);
    expect(decodeBoardShare("%%%").ok).toBe(false);
    expect(decodeBoardShare(toBase64Url("{not json")).ok).toBe(false);
    expect(decodeBoardShare(toBase64Url('{"kind":"option-hub/board","board":{"widgets":[{"type":"<script>"}]}}')).ok).toBe(false);
    expect(decodeBoardShare("A".repeat(70_000)).ok).toBe(false);
    // Hostile settings are sanitised rather than trusted.
    const evil = toBase64Url(JSON.stringify({ board: { name: "x", widgets: [{ type: "quickLinks", settings: { links: ["javascript:alert(1)", "//evil.test", "//evil", "/gex"] } }] } }));
    const r = decodeBoardShare(evil);
    expect(r.ok && r.board.widgets[0].settings.links).toEqual(["/gex"]);
  });
});
