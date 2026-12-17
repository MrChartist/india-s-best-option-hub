import { Switch } from "@/components/ui/switch";
import { resetPrefsSection, setToolbar } from "@/lib/personalise/actions";
import { TOOLBAR_WIDGETS } from "@/lib/personalise/labels";
import type { Preferences } from "@/lib/preferences";
import { ConfirmAction } from "./ConfirmAction";
import { SettingsRow, SettingsSection, SWITCH_HIT } from "./SettingsGroup";

export function ToolbarSection({ prefs }: { prefs: Preferences }) {
  const t = prefs.toolbar;
  return (
    <SettingsSection
      id="toolbar"
      title="Toolbar"
      description="Choose the widgets in the top bar."
      action={
        <ConfirmAction
          trigger="Reset"
          triggerLabel="Reset toolbar"
          title="Reset toolbar?"
          description="Every toolbar widget is shown again."
          confirmLabel="Reset toolbar"
          onConfirm={() => resetPrefsSection("toolbar")}
        />
      }
    >
      {TOOLBAR_WIDGETS.map((w) => {
        const id = `pref-toolbar-${w.key}`;
        return (
          <SettingsRow key={w.key} label={w.label} description={w.description} controlId={id} htmlLabel>
            <Switch
              id={id}
              checked={t[w.key]}
              onCheckedChange={(on) => setToolbar({ [w.key]: on })}
              aria-describedby={`${id}-desc`}
              className={SWITCH_HIT}
            />
          </SettingsRow>
        );
      })}
    </SettingsSection>
  );
}
