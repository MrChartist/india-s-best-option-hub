import { describe, expect, it } from "vitest";
import { DASH_LAYOUT_KEY, DEFAULT_LAYOUT, SECTION_IDS } from "@/components/dashboard/dashboardModel";
import { WORKSPACES_KEY } from "@/components/dashboard/workspaces";
import {
  BOARDS_KEY,
  BOARDS_SCHEMA_VERSION,
  DASHBOARD_STORAGE_KEYS,
  MAX_BOARDS,
  MAX_WIDGETS,
  loadBoards,
  loadBoardsWithOrigin,
  migrateWorkspaces,
  sanitizeBoardsState,
  saveBoards,
  templateById,
} from "@/lib/dashboards";

function memory(init: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(init));
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => (m.has(k) ? (m.get(k) as string) : null),
    key: (i) => Array.from(m.keys())[i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

const workspaces = {
  version: 1,
  activeId: "ws-b",
  workspaces: [
    { id: "default", name: "My dashboard", layout: { order: [...SECTION_IDS], hidden: [], density: "comfortable" } },
    { id: "ws-b", name: "Tuesday", layout: { order: ["expiry", "indices", ...SECTION_IDS.filter((s) => s !== "expiry" && s !== "indices")], hidden: ["movers", "sectors"], density: "compact" } },
  ],
};

describe("sanitizeBoardsState", () => {
  it("drops unknown widgets, repairs sizes and settings, and keeps ids unique", () => {
    const s = sanitizeBoardsState({
      activeId: "nope",
      boards: [
        {
          id: "a",
          name: "  Morning   scan ",
          density: "weird",
          widgets: [
            { id: "x", type: "miniChain", size: "S", height: "giant", settings: { symbol: "banknifty", strikes: 99, expiry: "soon", extra: 1 } },
            { id: "x", type: "note", size: "Full", settings: { text: "Plan\u0007 A\nB" } },
            { id: "y", type: "doesNotExist" },
            "junk",
          ],
        },
        { id: "a", name: "morning scan", widgets: [] },
        { name: "no widgets array" },
      ],
    });
    expect(s).not.toBeNull();
    const [a, b] = s!.boards;
    expect(s!.boards).toHaveLength(2);
    expect(s!.activeId).toBe("a");
    expect(a.name).toBe("Morning scan");
    expect(a.density).toBe("comfortable");
    expect(a.widgets.map((w) => w.type)).toEqual(["miniChain", "note"]);
    // Mini chain cannot be smaller than M; strikes clamp to 10; a bad expiry means "nearest".
    expect(a.widgets[0]).toMatchObject({ size: "M", height: "auto", settings: { symbol: "BANKNIFTY", strikes: 10, expiry: "" } });
    expect(a.widgets[0].settings).not.toHaveProperty("extra");
    expect(a.widgets[1].settings.text).toBe("Plan A\nB");
    expect(new Set(a.widgets.map((w) => w.id)).size).toBe(2);
    expect(b.id).not.toBe("a");
    expect(b.name).toBe("morning scan (2)");
  });

  it("caps boards and widgets", () => {
    const widgets = Array.from({ length: 60 }, (_, i) => ({ id: `w${i}`, type: "note" }));
    const boards = Array.from({ length: 30 }, (_, i) => ({ id: `b${i}`, name: `B${i}`, widgets }));
    const s = sanitizeBoardsState({ boards })!;
    expect(s.boards).toHaveLength(MAX_BOARDS);
    expect(s.boards[0].widgets).toHaveLength(MAX_WIDGETS);
  });

  it("returns null for anything that is not a state", () => {
    for (const raw of [null, 1, "x", [], {}, { boards: "x" }, { boards: [] }, { boards: [1, 2] }]) expect(sanitizeBoardsState(raw)).toBeNull();
  });
});

describe("storage and migration", () => {
  it("gives a first-time user the Market overview board", () => {
    const { state, origin } = loadBoardsWithOrigin(memory());
    expect(origin).toBe("default");
    expect(state.boards).toHaveLength(1);
    expect(state.boards[0].name).toBe("Market overview");
    expect(state.boards[0].widgets.map((w) => w.type)).toEqual(DEFAULT_LAYOUT.order);
    expect(state.boards[0].widgets.every((w) => w.size === "Full" && !w.hidden)).toBe(true);
  });

  it("migrates every workspace without losing order, hidden sections, density or the active one", () => {
    const store = memory({ [WORKSPACES_KEY]: JSON.stringify(workspaces) });
    const { state, origin } = loadBoardsWithOrigin(store);
    expect(origin).toBe("migrated");
    expect(state.version).toBe(BOARDS_SCHEMA_VERSION);
    expect(state.migratedFrom).toBe("workspaces");
    expect(state.activeId).toBe("ws-b");
    expect(state.boards.map((b) => b.name)).toEqual(["My dashboard", "Tuesday"]);
    const tue = state.boards[1];
    expect(tue.density).toBe("compact");
    expect(tue.widgets.map((w) => w.type)).toEqual(workspaces.workspaces[1].layout.order);
    expect(tue.widgets.filter((w) => w.hidden).map((w) => w.type)).toEqual(["movers", "sectors"]);
    // The old key is only read.
    expect(store.getItem(WORKSPACES_KEY)).toBe(JSON.stringify(workspaces));
    expect(store.getItem(BOARDS_KEY)).toBeNull();
  });

  it("is idempotent: migrating again, or after a save, gives the same boards", () => {
    const store = memory({ [WORKSPACES_KEY]: JSON.stringify(workspaces) });
    const first = loadBoards(store);
    const second = loadBoards(store);
    expect(second).toEqual(first);
    expect(migrateWorkspaces(JSON.parse(JSON.stringify(workspaces)))).toEqual(first);
    expect(saveBoards(first, store)).toBe(true);
    const { state, origin } = loadBoardsWithOrigin(store);
    expect(origin).toBe("stored");
    expect(state).toEqual(first);
    // Re-sanitising a sanitised state changes nothing.
    expect(sanitizeBoardsState(JSON.parse(JSON.stringify(state)))).toEqual(state);
  });

  it("migrates the single layout from before workspaces", () => {
    const store = memory({ [DASH_LAYOUT_KEY]: JSON.stringify({ order: ["breadth", ...SECTION_IDS.filter((x) => x !== "breadth")], hidden: ["indices"], density: "compact" }) });
    const s = loadBoards(store);
    expect(s.boards).toHaveLength(1);
    expect(s.boards[0].widgets[0].type).toBe("breadth");
    expect(s.boards[0].widgets.find((w) => w.type === "indices")?.hidden).toBe(true);
    expect(s.boards[0].density).toBe("compact");
  });

  it("falls back on corrupt or newer stored data and never throws on blocked storage", () => {
    expect(loadBoardsWithOrigin(memory({ [BOARDS_KEY]: "{not json" })).origin).toBe("default");
    expect(loadBoardsWithOrigin(memory({ [BOARDS_KEY]: JSON.stringify({ version: 99, activeId: "a", boards: [{ id: "a", widgets: [] }] }) })).origin).toBe("default");
    const blocked = memory();
    blocked.getItem = () => {
      throw new Error("blocked");
    };
    blocked.setItem = () => {
      throw new Error("full");
    };
    expect(loadBoards(blocked).boards).toHaveLength(1);
    expect(saveBoards(loadBoards(blocked), blocked)).toBe(false);
    expect(saveBoards(loadBoards(null), null)).toBe(false);
  });

  it("lists every key it uses for backups", () => {
    expect(DASHBOARD_STORAGE_KEYS).toEqual(expect.arrayContaining([BOARDS_KEY, WORKSPACES_KEY, DASH_LAYOUT_KEY]));
  });
});

describe("templates", () => {
  it("Market overview is exactly the old default dashboard", () => {
    const t = templateById("market-overview")!;
    expect(t.widgets.map((w) => w.type)).toEqual([...DEFAULT_LAYOUT.order]);
    expect(t.density).toBe(DEFAULT_LAYOUT.density);
  });

  it("ports the four presets and offers Blank", () => {
    expect(templateById("scalper")!.widgets.map((w) => w.type)).toEqual(["indices", "metrics", "positioning", "active", "movers", "breadth", "brief"]);
    expect(templateById("scalper")!.density).toBe("compact");
    expect(templateById("writer")!.widgets[0].type).toBe("indices");
    expect(templateById("swing")!.widgets.map((w) => w.type)).toContain("sectors");
    expect(templateById("expiry")!.widgets.map((w) => w.type)).toContain("expiry");
    expect(templateById("blank")!.widgets).toHaveLength(0);
  });
});
