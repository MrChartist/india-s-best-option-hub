import { Switch } from "@/components/ui/switch";
import { useTheme, type Palette, type ThemeMode } from "@/hooks/useTheme";
import { setAppearance, resetPrefsSection } from "@/lib/personalise/actions";
import type { Corners, Density, MotionPref, NumberGrouping, Preferences, TextScale } from "@/lib/preferences";
import { ACCENT_LABELS } from "@/lib/personalise/labels";
import { AccentPicker } from "./AccentPicker";
import { ConfirmAction } from "./ConfirmAction";
import { Segmented, type SegmentOption } from "./Segmented";
import { SettingsRow, SettingsSection, SWITCH_HIT } from "./SettingsGroup";

const THEME_OPTIONS: SegmentOption<ThemeMode>[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
];
const PALETTE_OPTIONS: SegmentOption<Palette>[] = [
  { value: "default", label: "Green / red" },
  { value: "cvd", label: "Blue / orange" },
];
const DENSITY_OPTIONS: SegmentOption<Density>[] = [
  { value: "comfortable", label: "Comfortable" },
  { value: "compact", label: "Compact" },
];
const TEXT_OPTIONS: SegmentOption<TextScale>[] = [
  { value: 0.9, label: "90%", ariaLabel: "90 percent" },
  { value: 1, label: "100%", ariaLabel: "100 percent" },
  { value: 1.1, label: "110%", ariaLabel: "110 percent" },
  { value: 1.2, label: "120%", ariaLabel: "120 percent" },
];
const CORNER_OPTIONS: SegmentOption<Corners>[] = [
  { value: "round", label: "Round" },
  { value: "capsule", label: "Capsule" },
  { value: "soft", label: "Soft" },
  { value: "square", label: "Square" },
];
const MOTION_OPTIONS: SegmentOption<MotionPref>[] = [
  { value: "system", label: "System" },
  { value: "reduced", label: "Reduced" },
  { value: "full", label: "Full" },
];
const GROUPING_OPTIONS: SegmentOption<NumberGrouping>[] = [
  { value: "indian", label: "1,23,456", ariaLabel: "Indian, 1,23,456" },
  { value: "international", label: "123,456", ariaLabel: "International, 123,456" },
  { value: "plain", label: "123456", ariaLabel: "Plain, 123456" },
];

export function AppearanceSection({ prefs }: { prefs: Preferences }) {
  const { mode, setMode, palette, setPalette } = useTheme();
  const a = prefs.appearance;
  return (
    <SettingsSection
      id="appearance"
      title="Appearance"
      description="How the terminal looks on this device."
      action={
        <ConfirmAction
          trigger="Reset"
          triggerLabel="Reset appearance"
          title="Reset appearance?"
          description="Theme, palette, accent, density, text size, corners, motion and number format go back to their defaults."
          confirmLabel="Reset appearance"
          onConfirm={() => {
            resetPrefsSection("appearance");
            setMode("system");
            setPalette("default");
          }}
        />
      }
    >
      <SettingsRow label="Theme" controlId="pref-theme" stack>
        <Segmented value={mode} options={THEME_OPTIONS} onChange={setMode} labelledBy="pref-theme-label" />
      </SettingsRow>
      <SettingsRow
        label="Gain and loss colours"
        description="Blue and orange are easier to tell apart with colour-vision deficiency."
        controlId="pref-palette"
        stack
      >
        <Segmented
          value={palette}
          options={PALETTE_OPTIONS}
          onChange={setPalette}
          labelledBy="pref-palette-label"
          describedBy="pref-palette-desc"
        />
      </SettingsRow>
      <SettingsRow label="Accent" description={`${ACCENT_LABELS[a.accent]}: buttons, focus and selection.`} controlId="pref-accent" stack>
        <AccentPicker value={a.accent} onChange={(accent) => setAppearance({ accent })} labelledBy="pref-accent-label" />
      </SettingsRow>
      <SettingsRow label="Density" description="Compact fits more rows in tables and cards." controlId="pref-density" stack>
        <Segmented
          value={a.density}
          options={DENSITY_OPTIONS}
          onChange={(density) => setAppearance({ density })}
          labelledBy="pref-density-label"
          describedBy="pref-density-desc"
        />
      </SettingsRow>
      <SettingsRow label="Text size" controlId="pref-text" stack>
        <Segmented value={a.textScale} options={TEXT_OPTIONS} onChange={(textScale) => setAppearance({ textScale })} labelledBy="pref-text-label" />
      </SettingsRow>
      <SettingsRow label="Corners" controlId="pref-corners" stack>
        <Segmented value={a.corners} options={CORNER_OPTIONS} onChange={(corners) => setAppearance({ corners })} labelledBy="pref-corners-label" />
      </SettingsRow>
      <SettingsRow label="Motion" description="System follows your device's reduce-motion setting." controlId="pref-motion" stack>
        <Segmented
          value={a.motion}
          options={MOTION_OPTIONS}
          onChange={(motion) => setAppearance({ motion })}
          labelledBy="pref-motion-label"
          describedBy="pref-motion-desc"
        />
      </SettingsRow>
      <SettingsRow
        label="Number grouping"
        description="Indian lakh and crore grouping, international thousands, or no separators."
        controlId="pref-grouping"
        stack
      >
        <Segmented
          value={a.numberGrouping}
          options={GROUPING_OPTIONS}
          onChange={(numberGrouping) => setAppearance({ numberGrouping })}
          labelledBy="pref-grouping-label"
          describedBy="pref-grouping-desc"
          className="font-num tabular-nums"
        />
      </SettingsRow>
      <SettingsRow label="Show points next to %" description="For example +125.40 (0.51%) instead of +0.51%." controlId="pref-points" htmlLabel>
        <Switch
          id="pref-points"
          checked={a.showPoints}
          onCheckedChange={(showPoints) => setAppearance({ showPoints })}
          aria-describedby="pref-points-desc"
          className={SWITCH_HIT}
        />
      </SettingsRow>
    </SettingsSection>
  );
}
