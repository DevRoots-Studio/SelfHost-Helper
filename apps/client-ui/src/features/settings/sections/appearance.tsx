import type { ReactNode } from "react";
import { useAtom } from "@effect/atom-react";
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { SegmentedControl, SettingsRow, SettingsSection } from "../../../components/ui";
import { themePreferenceAtom, type ThemePreference } from "../../../lib/theme/theme";
import { SettingsPage } from "../settings-layout";

const THEMES = [
  { value: "system", label: "System", icon: <MonitorIcon /> },
  { value: "light", label: "Light", icon: <SunIcon /> },
  { value: "dark", label: "Dark", icon: <MoonIcon /> },
] as const satisfies readonly { value: ThemePreference; label: string; icon: ReactNode }[];

export function AppearanceSettings() {
  const [theme, setTheme] = useAtom(themePreferenceAtom);
  return (
    <SettingsPage title="Appearance" description="How SelfHost Helper looks on this device.">
      <SettingsSection>
        <SettingsRow
          title="Theme"
          description="System follows your computer's light or dark setting."
          control={
            <SegmentedControl<ThemePreference>
              aria-label="Theme"
              value={theme}
              onValueChange={(next) => setTheme(next)}
              options={THEMES}
            />
          }
        />
      </SettingsSection>
    </SettingsPage>
  );
}
