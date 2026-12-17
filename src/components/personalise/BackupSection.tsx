import { useRef, useState, type ChangeEvent } from "react";
import { toast } from "sonner";
import { Download, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useTheme } from "@/hooks/useTheme";
import { downloadText } from "@/lib/download";
import {
  applyBackup,
  backupFileName,
  buildBackup,
  parseBackup,
  previewImport,
  serializeBackup,
  type BackupChange,
  type BackupFile,
} from "@/lib/personalise/backup";
import { resetPreferences } from "@/lib/preferences";
import { formatDateIST, formatTimeIST } from "@/lib/options/format";
import { ConfirmAction } from "./ConfirmAction";
import { SettingsRow, SettingsSection } from "./SettingsGroup";

const STATUS: Record<BackupChange["status"], { label: string; variant: "info" | "warning" | "neutral" }> = {
  add: { label: "New", variant: "info" },
  change: { label: "Replaces", variant: "warning" },
  same: { label: "No change", variant: "neutral" },
};

interface PendingImport {
  backup: BackupFile;
  changes: BackupChange[];
  dropped: string[];
  fileName: string;
}

/** Reload so every store (dashboards, watchlist, alerts) reads the imported records. */
function reloadApp() {
  window.location.reload();
}

export function BackupSection() {
  const { setMode, setPalette } = useTheme();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<PendingImport | null>(null);

  const onExport = () => {
    const backup = buildBackup(window.localStorage);
    const n = Object.keys(backup.entries).length;
    const ok = downloadText(backupFileName(), serializeBackup(backup), "application/json");
    if (ok) toast.success("Backup saved", { description: `${n} ${n === 1 ? "item" : "items"}. Broker keys are never included.` });
    else toast.error("Could not save the backup", { description: "Your browser blocked the download." });
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    let text = "";
    try {
      text = await file.text();
    } catch {
      toast.error("Could not read the file");
      return;
    }
    const parsed = parseBackup(text);
    if (!parsed.ok) {
      toast.error("Could not import", { description: parsed.error });
      return;
    }
    setPending({
      backup: parsed.backup,
      changes: previewImport(parsed.backup, window.localStorage),
      dropped: parsed.dropped,
      fileName: file.name,
    });
  };

  const confirmImport = () => {
    if (!pending) return;
    const written = applyBackup(pending.backup, window.localStorage);
    setPending(null);
    toast.success("Settings imported", { description: `${written.length} ${written.length === 1 ? "item" : "items"} restored. Reloading.` });
    window.setTimeout(reloadApp, 600);
  };

  const changed = pending?.changes.filter((c) => c.status !== "same").length ?? 0;
  const exportedAt = pending?.backup.exportedAt ? new Date(pending.backup.exportedAt) : null;
  const exportedLabel =
    exportedAt && Number.isFinite(exportedAt.getTime()) ? `${formatDateIST(exportedAt)}, ${formatTimeIST(exportedAt)}` : null;

  return (
    <SettingsSection id="backup" title="Backup" description="Move your setup to another device, or start over.">
      <SettingsRow
        label="Export settings"
        description="Preferences, theme, dashboards, watchlist and alert rules in one JSON file. Broker keys and tokens are never included."
        controlId="pref-export"
        stack
      >
        <Button id="pref-export" variant="secondary" onClick={onExport} aria-describedby="pref-export-desc" className="max-sm:w-full [@media(pointer:coarse)]:h-11">
          <Download aria-hidden="true" />
          Export
        </Button>
      </SettingsRow>

      <SettingsRow label="Import settings" description="Shows what will change before anything is replaced." controlId="pref-import" stack>
        <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={onFile} data-testid="personalise-import-input" />
        <Button
          id="pref-import"
          variant="secondary"
          onClick={() => fileRef.current?.click()}
          aria-describedby="pref-import-desc"
          className="max-sm:w-full [@media(pointer:coarse)]:h-11"
        >
          <Upload aria-hidden="true" />
          Import
        </Button>
      </SettingsRow>

      <SettingsRow
        label="Reset all settings"
        description="Every option on this page goes back to its default. Dashboards, watchlist and alerts are kept."
        controlId="pref-reset-all"
        stack
      >
        <ConfirmAction
          trigger="Reset all"
          title="Reset all settings?"
          description="Appearance, startup, toolbar and navigation settings go back to their defaults. Your dashboards, watchlist and alerts are not touched."
          confirmLabel="Reset all"
          triggerVariant="destructive"
          destructive
          onConfirm={() => {
            resetPreferences();
            setMode("system");
            setPalette("default");
            toast.success("Settings reset");
          }}
        />
      </SettingsRow>

      <Dialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Import settings?</DialogTitle>
            <DialogDescription>
              {pending?.fileName}
              {exportedLabel ? ` · exported ${exportedLabel}` : ""}.{" "}
              {changed === 0 ? "Nothing here differs from this device." : `${changed} of ${pending?.changes.length} items will be added or replaced.`}
            </DialogDescription>
          </DialogHeader>
          <ul className="max-h-[50vh] divide-y divide-border overflow-auto rounded-tile border border-border" aria-label="Changes">
            {pending?.changes.map((c) => (
              <li key={c.key} className="flex min-h-11 items-center justify-between gap-3 px-3 py-2 text-body">
                <span className="min-w-0 truncate">{c.label}</span>
                <Badge variant={STATUS[c.status].variant}>{STATUS[c.status].label}</Badge>
              </li>
            ))}
            {pending && pending.changes.length === 0 ? <li className="px-3 py-3 text-body text-muted-foreground">The file has no settings in it.</li> : null}
          </ul>
          {pending && pending.dropped.length > 0 ? (
            <p className="text-body-sm font-regular text-muted-foreground">
              {pending.dropped.length} unknown or private {pending.dropped.length === 1 ? "entry was" : "entries were"} skipped.
            </p>
          ) : null}
          <DialogFooter className="gap-2">
            <Button variant="secondary" onClick={() => setPending(null)}>
              Cancel
            </Button>
            <Button onClick={confirmImport} disabled={!pending || changed === 0}>
              Import and reload
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  );
}
