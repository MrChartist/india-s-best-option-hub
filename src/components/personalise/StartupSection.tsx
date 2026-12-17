import { useMemo } from "react";
import { SymbolSearch } from "@/components/option-chain/SymbolSearch";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { resetPrefsSection, setDefaults } from "@/lib/personalise/actions";
import { isValidLandingPath, landingChoices } from "@/lib/personalise/landing";
import { refreshLabel } from "@/lib/personalise/labels";
import { REFRESH_CHOICES, type Preferences, type RefreshSec } from "@/lib/preferences";
import { ROUTE_GROUPS } from "@/lib/routes";
import { ConfirmAction } from "./ConfirmAction";
import { SettingsRow, SettingsSection, SWITCH_HIT } from "./SettingsGroup";

const TRIGGER = "w-full sm:w-56 [@media(pointer:coarse)]:h-11";

export function StartupSection({ prefs }: { prefs: Preferences }) {
  const d = prefs.defaults;
  const groups = useMemo(() => {
    const choices = landingChoices();
    return ROUTE_GROUPS.map((g) => ({ group: g, routes: choices.filter((r) => r.group === g) })).filter((g) => g.routes.length > 0);
  }, []);
  const landing = isValidLandingPath(d.landingPath) ? d.landingPath : "/";

  return (
    <SettingsSection
      id="startup"
      title="Startup and defaults"
      description="What opens first and the values pages start with."
      action={
        <ConfirmAction
          trigger="Reset"
          triggerLabel="Reset startup and defaults"
          title="Reset startup and defaults?"
          description="The landing page, default symbol, refresh rate and leave confirmation go back to their defaults."
          confirmLabel="Reset"
          onConfirm={() => resetPrefsSection("defaults")}
        />
      }
    >
      <SettingsRow
        label="Landing page"
        description="Opens when you start the terminal. The Dashboard stays one tap away."
        controlId="pref-landing"
        stack
      >
        <Select value={landing} onValueChange={(landingPath) => setDefaults({ landingPath })}>
          <SelectTrigger id="pref-landing" aria-labelledby="pref-landing-label pref-landing" aria-describedby="pref-landing-desc" className={TRIGGER}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {groups.map(({ group, routes }) => (
              <SelectGroup key={group}>
                <SelectLabel>{group}</SelectLabel>
                {routes.map((r) => (
                  <SelectItem key={r.path} value={r.path}>
                    {r.navLabel}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>

      <SettingsRow label="Default symbol" description="Pre-selected on pages that take an underlying." controlId="pref-symbol" stack>
        <div className="max-sm:w-full [&>button]:max-sm:w-full [&>button]:[@media(pointer:coarse)]:h-11">
          <SymbolSearch value={d.symbol} onSelect={(symbol) => setDefaults({ symbol })} />
        </div>
      </SettingsRow>

      <SettingsRow label="Refresh rate" description="How often live prices refresh. Automatic follows the data source." controlId="pref-refresh" stack>
        <Select value={String(d.refreshSec)} onValueChange={(v) => setDefaults({ refreshSec: Number(v) as RefreshSec })}>
          <SelectTrigger id="pref-refresh" aria-labelledby="pref-refresh-label pref-refresh" aria-describedby="pref-refresh-desc" className={TRIGGER}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {REFRESH_CHOICES.map((s) => (
              <SelectItem key={s} value={String(s)}>
                {refreshLabel(s)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>

      <SettingsRow
        label="Confirm before leaving"
        description="Ask before leaving a page with unsaved strategy legs or orders."
        controlId="pref-confirm-leave"
        htmlLabel
      >
        <Switch
          id="pref-confirm-leave"
          checked={d.confirmLeave}
          onCheckedChange={(confirmLeave) => setDefaults({ confirmLeave })}
          aria-describedby="pref-confirm-leave-desc"
          className={SWITCH_HIT}
        />
      </SettingsRow>
    </SettingsSection>
  );
}
