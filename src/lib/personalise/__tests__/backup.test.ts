import { describe, expect, it } from "vitest";
import {
  applyBackup,
  backupFileName,
  buildBackup,
  parseBackup,
  previewImport,
  serializeBackup,
  type StorageLike,
} from "../backup";
import { DASHBOARD_STORAGE_KEYS } from "@/lib/dashboards/storage";
import { BACKUP_KEYS, isBackupKey, isSecretStorageKey } from "../storageKeys";

class MapStorage implements StorageLike {
  map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.map.has(k) ? (this.map.get(k) as string) : null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
}

const PREFS = { version: 1, appearance: { accent: "teal" }, defaults: { symbol: "BANKNIFTY" } };
const WATCHLIST = [{ symbol: "NIFTY" }, { symbol: "RELIANCE" }];
const RULES = [{ id: "r1", type: "price", symbol: "NIFTY", above: 25000 }];

function seeded(): MapStorage {
  const s = new MapStorage();
  s.setItem("mc_prefs_v1", JSON.stringify(PREFS));
  s.setItem("theme", "dark");
  s.setItem("palette", "cvd");
  s.setItem("mc_dash_layout_v1", JSON.stringify({ widgets: ["ticker", "chain"] }));
  s.setItem("mc_dash_workspaces_v1", JSON.stringify([{ id: "w1", name: "Expiry day" }]));
  s.setItem("mc_dash_builder_v2", JSON.stringify({ boards: [{ id: "b1" }] }));
  s.setItem("mc_watchlist_v1", JSON.stringify(WATCHLIST));
  s.setItem("mc_alert_rules_v1", JSON.stringify(RULES));
  s.setItem("mc_alert_settings_v1", JSON.stringify({ toast: true, webhook: true, webhookUrl: "https://hooks.example/T000/SECRET" }));
  // Secrets and unrelated data that must never be exported.
  s.setItem("mc_broker_vault_v1", JSON.stringify({ iv: "abc", data: "cipher" }));
  s.setItem("mc_broker_session_v1", JSON.stringify({ dhan: { accessToken: "eyJhbGciOi" } }));
  s.setItem("mc_broker_storage_mode", "encrypted");
  s.setItem("optionsdesk_broker_keys", JSON.stringify([{ apiKey: "k", apiSecret: "s" }]));
  s.setItem("mc_dash_api_token", JSON.stringify("tok_live_123"));
  s.setItem("mc_dash_secret_v1", JSON.stringify("hunter2"));
  s.setItem("upstox_access_token", "tok");
  s.setItem("mc_journal_v1", JSON.stringify([{ note: "private" }]));
  return s;
}

describe("backup keys", () => {
  it("lists the real keys in one place", () => {
    expect(BACKUP_KEYS.map((k) => k.key)).toEqual([
      "mc_prefs_v1",
      "theme",
      "palette",
      "mc_dash_boards_v2",
      "mc_dash_workspaces_v1",
      "mc_dash_layout_v1",
      "mc_dash_welcome_dismissed_v1",
      "mc_onboarding_tour_v1",
      "mc_watchlist_v1",
      "mc_alert_rules_v1",
      "mc_alert_settings_v1",
    ]);
    // Every key the dashboard builder persists is backed up.
    for (const k of DASHBOARD_STORAGE_KEYS) expect(isBackupKey(k)).toBe(true);
  });

  it("treats credential-looking names as secret", () => {
    for (const k of ["mc_broker_vault_v1", "mc_broker_session_v1", "optionsdesk_broker_keys", "mc_dash_api_token", "my_secret", "privateKey", "mc_dash_access_key_v1"]) {
      expect(isSecretStorageKey(k)).toBe(true);
      expect(isBackupKey(k)).toBe(false);
    }
    expect(isBackupKey("mc_dash_builder_v2")).toBe(true);
    expect(isBackupKey("mc_journal_v1")).toBe(false);
  });
});

describe("export", () => {
  it("collects preferences, theme, dashboards, watchlist and alerts", () => {
    const b = buildBackup(seeded(), new Date("2026-12-17T10:00:00Z"));
    expect(Object.keys(b.entries).sort()).toEqual(
      [
        "mc_alert_rules_v1",
        "mc_alert_settings_v1",
        "mc_dash_builder_v2",
        "mc_dash_layout_v1",
        "mc_dash_workspaces_v1",
        "mc_prefs_v1",
        "mc_watchlist_v1",
        "palette",
        "theme",
      ].sort(),
    );
    expect(b.entries.theme).toBe("dark");
    expect(b.entries.mc_watchlist_v1).toEqual(WATCHLIST);
    expect(b.exportedAt).toBe("2026-12-17T10:00:00.000Z");
  });

  it("never exports broker credentials, tokens, secrets or key material", () => {
    const text = serializeBackup(buildBackup(seeded()));
    for (const leak of [
      "mc_broker",
      "optionsdesk_broker_keys",
      "accessToken",
      "eyJhbGciOi",
      "apiSecret",
      "cipher",
      "tok_live_123",
      "hunter2",
      "upstox_access_token",
      "webhookUrl",
      "hooks.example",
      "mc_journal_v1",
    ]) {
      expect(text).not.toContain(leak);
    }
    // The non-secret part of a scrubbed record survives.
    expect(JSON.parse(text).entries.mc_alert_settings_v1).toEqual({ toast: true, webhook: true });
  });

  it("names the file with the IST date", () => {
    expect(backupFileName(new Date("2026-12-17T20:00:00Z"))).toBe("option-hub-backup-2026-12-18.json");
  });
});

describe("import", () => {
  it("round-trips onto a fresh device", () => {
    const text = serializeBackup(buildBackup(seeded()));
    const fresh = new MapStorage();
    fresh.setItem("theme", "dark");
    fresh.setItem("mc_watchlist_v1", JSON.stringify([{ symbol: "TCS" }]));
    const parsed = parseBackup(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const preview = previewImport(parsed.backup, fresh);
    const byKey = Object.fromEntries(preview.map((c) => [c.key, c.status]));
    expect(byKey.theme).toBe("same");
    expect(byKey.mc_watchlist_v1).toBe("change");
    expect(byKey.mc_prefs_v1).toBe("add");
    expect(preview[0].key).toBe("mc_prefs_v1");
    const written = applyBackup(parsed.backup, fresh);
    expect(written).toContain("mc_dash_builder_v2");
    expect(JSON.parse(fresh.getItem("mc_watchlist_v1") ?? "null")).toEqual(WATCHLIST);
    expect(JSON.parse(fresh.getItem("mc_prefs_v1") ?? "null")).toEqual(PREFS);
    expect(fresh.getItem("palette")).toBe("cvd");
    // A second export from the restored device matches the first.
    const again = buildBackup(fresh);
    expect(again.entries).toEqual(parsed.backup.entries);
  });

  it("drops secrets, unknown keys and invalid theme values from an imported file", () => {
    const evil = JSON.stringify({
      app: "option-hub",
      kind: "personalise-backup",
      version: 1,
      entries: {
        mc_broker_vault_v1: { data: "x" },
        mc_dash_token: "t",
        mc_journal_v1: [],
        theme: "neon",
        palette: "cvd",
        mc_watchlist_v1: [{ symbol: "NIFTY", apiKey: "k" }],
      },
    });
    const parsed = parseBackup(evil);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(Object.keys(parsed.backup.entries).sort()).toEqual(["mc_watchlist_v1", "palette"]);
    expect(parsed.dropped.sort()).toEqual(["mc_broker_vault_v1", "mc_dash_token", "mc_journal_v1", "theme"]);
    const s = new MapStorage();
    applyBackup(parsed.backup, s);
    expect(s.getItem("mc_broker_vault_v1")).toBeNull();
    expect(JSON.parse(s.getItem("mc_watchlist_v1") ?? "null")).toEqual([{ symbol: "NIFTY" }]);
  });

  it("rejects files that are not Option Hub backups", () => {
    expect(parseBackup("").ok).toBe(false);
    expect(parseBackup("{nope").ok).toBe(false);
    expect(parseBackup(JSON.stringify({ app: "other", kind: "personalise-backup", version: 1, entries: {} })).ok).toBe(false);
    expect(parseBackup(JSON.stringify({ app: "option-hub", kind: "personalise-backup", version: 99, entries: {} })).ok).toBe(false);
    expect(parseBackup(JSON.stringify({ app: "option-hub", kind: "personalise-backup", version: 1 })).ok).toBe(false);
  });
});
