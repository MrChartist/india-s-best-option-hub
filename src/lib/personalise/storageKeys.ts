/**
 * Every localStorage key the Personalise backup knows about, in one place.
 *
 * The backup is an allow-list: only the keys below (plus any dashboard key that starts with
 * DASHBOARD_KEY_PREFIX, so new dashboard-builder records are picked up without a change here) are
 * ever exported or imported. Broker credentials are never on the list, and `isSecretStorageKey`
 * blocks them a second time by name.
 *
 * Dashboard keys come from the dashboard builder's own list (DASHBOARD_STORAGE_KEYS in
 * src/lib/dashboards/storage.ts), so a new board record is backed up without a change here. The
 * other keys are literal strings, so a renamed constant elsewhere shows up as a failing test
 * instead of a silently empty backup.
 */
import { DASHBOARD_STORAGE_KEYS } from "@/lib/dashboards/storage";
import { PREFS_STORAGE_KEY } from "@/lib/preferences";

export type BackupSection = "preferences" | "theme" | "dashboards" | "watchlist" | "alerts";

export interface BackupKeyDef {
  key: string;
  /** Sentence-case label for the import preview. */
  label: string;
  section: BackupSection;
  /** Stored as a bare string (not JSON). */
  raw?: boolean;
  /** For raw keys: the only values accepted on import. */
  allowed?: readonly string[];
}

/** Dashboard workspaces and layouts: any key starting with this is collected too. */
export const DASHBOARD_KEY_PREFIX = "mc_dash";

export const BACKUP_KEYS: readonly BackupKeyDef[] = [
  { key: PREFS_STORAGE_KEY, label: "Terminal preferences", section: "preferences" },
  { key: "theme", label: "Theme", section: "theme", raw: true, allowed: ["light", "dark", "system"] },
  { key: "palette", label: "Colour-blind palette", section: "theme", raw: true, allowed: ["default", "cvd"] },
  { key: "mc_dash_boards_v2", label: "Dashboards", section: "dashboards" },
  { key: "mc_dash_workspaces_v1", label: "Dashboard workspaces", section: "dashboards" },
  { key: "mc_dash_layout_v1", label: "Dashboard layout (older version)", section: "dashboards" },
  { key: "mc_dash_welcome_dismissed_v1", label: "Dashboard welcome dismissed", section: "dashboards" },
  { key: "mc_onboarding_tour_v1", label: "Dashboard tour progress", section: "dashboards" },
  { key: "mc_watchlist_v1", label: "Watchlist", section: "watchlist" },
  { key: "mc_alert_rules_v1", label: "Alert rules", section: "alerts" },
  { key: "mc_alert_settings_v1", label: "Alert delivery settings", section: "alerts" },
];

/** Keys that must never leave the device, whatever their name looks like. */
export const NEVER_EXPORT_KEYS: readonly string[] = [
  "mc_broker_vault_v1",
  "mc_broker_session_v1",
  "mc_broker_storage_mode",
  "optionsdesk_broker_keys",
  "optionsdesk_live_trading_enabled",
];

/** Field-name fragments that mark credentials or key material (compared without case or separators). */
const SECRET_FIELD_RE =
  /token|secret|passw|passphrase|credential|apikey|privatekey|secretkey|accesskey|clientsecret|signingkey|keymaterial|mpin|totp|cookie|bearer|webhookurl/;

/** True for an object field whose name suggests credentials or key material. */
export function isSecretFieldName(name: string): boolean {
  return SECRET_FIELD_RE.test(name.toLowerCase().replace(/[^a-z0-9]/g, ""));
}

/**
 * True for a storage key that must never be exported or imported: the broker credentials vault and
 * session, and any key whose name contains token, secret, password, key material, vault, session or
 * broker.
 */
export function isSecretStorageKey(name: string): boolean {
  if (NEVER_EXPORT_KEYS.includes(name)) return true;
  if (isSecretFieldName(name)) return true;
  return /vault|session|broker/.test(name.toLowerCase());
}

/** Whether a key belongs in the backup: on the list or a dashboard key, and never a secret. */
export function isBackupKey(key: string): boolean {
  if (isSecretStorageKey(key)) return false;
  if (BACKUP_KEYS.some((d) => d.key === key) || DASHBOARD_STORAGE_KEYS.includes(key)) return true;
  return key.startsWith(DASHBOARD_KEY_PREFIX) && /^[a-z0-9_]+$/i.test(key) && key.length <= 64;
}

/** Label and section for a key, including dashboard keys found by prefix. */
export function describeBackupKey(key: string): BackupKeyDef {
  return (
    BACKUP_KEYS.find((d) => d.key === key) ?? {
      key,
      label: `Dashboard data (${key.replace(/^mc_dash_?/, "").replace(/_v\d+$/, "").replace(/_/g, " ") || "main"})`,
      section: "dashboards",
    }
  );
}
