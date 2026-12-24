/**
 * Personalise: the one place for terminal-wide settings. Appearance, startup and defaults, the
 * toolbar and a backup of everything, as a grouped settings list (one card per section) that works
 * from 320 px phones up. Every change saves at once and applies across the app (and other tabs).
 */
import { PageHeader } from "@/components/PageHeader";
import { AppearanceSection } from "@/components/personalise/AppearanceSection";
import { BackupSection } from "@/components/personalise/BackupSection";
import { PreviewCard } from "@/components/personalise/PreviewCard";
import { StartupSection } from "@/components/personalise/StartupSection";
import { ToolbarSection } from "@/components/personalise/ToolbarSection";
import { usePageMeta } from "@/hooks/useDocumentTitle";
import { usePreferences } from "@/lib/preferences";

export default function Personalise() {
  usePageMeta({
    title: "Personalise",
    description: "Theme, accent, density, text size, startup page, toolbar and backup for Option Hub.",
  });
  const prefs = usePreferences();

  return (
    <div className="mx-auto w-full max-w-5xl pb-8">
      <PageHeader
        variant="compact"
        title="Personalise"
        description="Make the terminal yours. Changes save on this device straight away."
      />
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <aside className="lg:order-2 lg:sticky" style={{ top: "calc(var(--shell-top, 0px) + 0.75rem)" }}>
          <PreviewCard prefs={prefs} />
        </aside>
        <div className="min-w-0 space-y-8 lg:order-1">
          <AppearanceSection prefs={prefs} />
          <StartupSection prefs={prefs} />
          <ToolbarSection prefs={prefs} />
          <BackupSection />
        </div>
      </div>
    </div>
  );
}
