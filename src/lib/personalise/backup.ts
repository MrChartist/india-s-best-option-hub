/**
 * One-file backup of everything the user has personalised: preferences, theme and palette,
 * dashboard workspaces, the watchlist and alert rules.
 *
 * Safety rules:
 * - Allow-list only (src/lib/personalise/storageKeys.ts). Broker credentials, sessions and any key
 *   or field whose name looks like a token, secret or key material are never exported, and an
 *   import that carries them has them dropped.
 * - Never trust an imported file: it is parsed, checked for shape and size, and previewed (what will
 *   be added, changed or left alone) before anything is written.
 * - Pure functions over a Storage-like object, so the logic is tested without a browser.
 */
import { DASHBOARD_STORAGE_KEYS } from "@/lib/dashboards/storage";
import { BACKUP_KEYS, describeBackupKey, isBackupKey, isSecretFieldName, type BackupKeyDef } from "./storageKeys";

export const BACKUP_APP = "option-hub";
export const BACKUP_KIND = "personalise-backup";
export const BACKUP_VERSION = 1;
/** Refuse files larger than this (characters); a real backup is a few kilobytes. */
export const BACKUP_MAX_CHARS = 2_000_000;

export interface BackupFile {
  app: typeof BACKUP_APP;
  kind: typeof BACKUP_KIND;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  /** Storage key → parsed JSON value (or the raw string for `raw` keys). */
  entries: Record<string, unknown>;
}

/** The slice of Storage the backup needs (window.localStorage satisfies it). */
export interface StorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Deep copy with every field whose name looks like a secret removed (and nesting capped). */
export function scrubSecrets(value: unknown, depth = 0): unknown {
  if (depth > 12) return null;
  if (Array.isArray(value)) return value.map((v) => scrubSecrets(v, depth + 1));
  if (isObj(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (isSecretFieldName(k)) continue;
      out[k] = scrubSecrets(v, depth + 1);
    }
    return out;
  }
  return value;
}

function decode(def: BackupKeyDef, raw: string): unknown {
  if (def.raw) return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function encode(def: BackupKeyDef, value: unknown): string | null {
  if (def.raw) {
    if (typeof value !== "string" || value.length > 64) return null;
    return !def.allowed || def.allowed.includes(value) ? value : null;
  }
  try {
    return JSON.stringify(value);
  } catch {
    return null;
  }
}

/** Every backup key present in storage: the fixed list plus dashboard keys found by prefix. */
export function collectBackupKeys(storage: StorageLike): string[] {
  const keys = new Set<string>();
  for (const d of BACKUP_KEYS) if (storage.getItem(d.key) !== null) keys.add(d.key);
  for (const k of DASHBOARD_STORAGE_KEYS) if (isBackupKey(k) && storage.getItem(k) !== null) keys.add(k);
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && isBackupKey(k) && storage.getItem(k) !== null) keys.add(k);
  }
  return [...keys].sort();
}

/** Build the backup record from storage. Unparseable values are skipped, secrets scrubbed. */
export function buildBackup(storage: StorageLike, now: Date = new Date()): BackupFile {
  const entries: Record<string, unknown> = {};
  for (const key of collectBackupKeys(storage)) {
    const def = describeBackupKey(key);
    const raw = storage.getItem(key);
    if (raw === null) continue;
    const value = decode(def, raw);
    if (value === undefined) continue;
    entries[key] = scrubSecrets(value);
  }
  return { app: BACKUP_APP, kind: BACKUP_KIND, version: BACKUP_VERSION, exportedAt: now.toISOString(), entries };
}

/** Pretty JSON text for the downloaded file. */
export function serializeBackup(backup: BackupFile): string {
  return `${JSON.stringify(backup, null, 2)}\n`;
}

/** "option-hub-backup-2026-12-17.json" (IST calendar date). */
export function backupFileName(now: Date = new Date()): string {
  const ist = new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
  return `option-hub-backup-${ist}.json`;
}

export type ParseResult = { ok: true; backup: BackupFile; dropped: string[] } | { ok: false; error: string };

/** Validate an imported file. Unknown and secret keys are dropped (and listed), never written. */
export function parseBackup(text: string): ParseResult {
  if (typeof text !== "string" || text.length === 0) return { ok: false, error: "The file is empty." };
  if (text.length > BACKUP_MAX_CHARS) return { ok: false, error: "The file is too large to be an Option Hub backup." };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "The file is not valid JSON." };
  }
  if (!isObj(data) || data.app !== BACKUP_APP || data.kind !== BACKUP_KIND) {
    return { ok: false, error: "This is not an Option Hub backup file." };
  }
  if (typeof data.version !== "number" || data.version > BACKUP_VERSION) {
    return { ok: false, error: "This backup was made by a newer version of Option Hub." };
  }
  if (!isObj(data.entries)) return { ok: false, error: "The backup has no settings in it." };
  const entries: Record<string, unknown> = {};
  const dropped: string[] = [];
  for (const [key, value] of Object.entries(data.entries)) {
    if (!isBackupKey(key)) {
      dropped.push(key);
      continue;
    }
    const def = describeBackupKey(key);
    if (value === undefined || encode(def, value) === null) {
      dropped.push(key);
      continue;
    }
    entries[key] = scrubSecrets(value);
  }
  return {
    ok: true,
    dropped,
    backup: {
      app: BACKUP_APP,
      kind: BACKUP_KIND,
      version: BACKUP_VERSION,
      exportedAt: typeof data.exportedAt === "string" ? data.exportedAt : "",
      entries,
    },
  };
}

export type ChangeStatus = "add" | "change" | "same";

export interface BackupChange {
  key: string;
  label: string;
  section: BackupKeyDef["section"];
  status: ChangeStatus;
}

/** What importing `backup` would do to `storage`, per key, in list order. */
export function previewImport(backup: BackupFile, storage: StorageLike): BackupChange[] {
  const order = (k: string) => {
    const i = BACKUP_KEYS.findIndex((d) => d.key === k);
    return i === -1 ? BACKUP_KEYS.length : i;
  };
  return Object.keys(backup.entries)
    .sort((a, b) => order(a) - order(b) || a.localeCompare(b))
    .map((key) => {
      const def = describeBackupKey(key);
      const next = encode(def, backup.entries[key]);
      const cur = storage.getItem(key);
      let status: ChangeStatus = "change";
      if (cur === null) status = "add";
      else if (next !== null && sameValue(def, cur, next)) status = "same";
      return { key, label: def.label, section: def.section, status };
    });
}

function sameValue(def: BackupKeyDef, cur: string, next: string): boolean {
  if (def.raw) return cur === next;
  try {
    return JSON.stringify(JSON.parse(cur)) === next;
  } catch {
    return false;
  }
}

/** Write the backup's entries to storage. Returns the keys written. Never touches other keys. */
export function applyBackup(backup: BackupFile, storage: StorageLike): string[] {
  const written: string[] = [];
  for (const [key, value] of Object.entries(backup.entries)) {
    if (!isBackupKey(key)) continue;
    const def = describeBackupKey(key);
    const text = encode(def, scrubSecrets(value));
    if (text === null) continue;
    try {
      storage.setItem(key, text);
      written.push(key);
    } catch {
      /* quota: skip this key, keep going */
    }
  }
  return written;
}
