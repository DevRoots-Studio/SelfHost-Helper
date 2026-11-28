import { useAtom } from "@effect/atom-react";
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  ColorPicker,
  SegmentedControl,
  SettingsRow,
  SettingsSection,
} from "../../../components/ui";
import { ACCENTS, PALETTE, type Accent } from "../../../lib/palette";
import { accentAtom, themePreferenceAtom, type ThemePreference } from "../../../lib/theme/theme";
import { SettingsPage } from "../settings-dialog";

const THEMES = [
  { value: "system", label: "System", icon: <MonitorIcon /> },
  { value: "light", label: "Light", icon: <SunIcon /> },
  { value: "dark", label: "Dark", icon: <MoonIcon /> },
] as const satisfies readonly { value: ThemePreference; label: string; icon: ReactNode }[];

const ACCENT_COLORS = PALETTE.filter((c) => (ACCENTS as readonly string[]).includes(c.key));

export function AppearanceSettings() {
  const [theme, setTheme] = useAtom(themePreferenceAtom);
  const [accent, setAccent] = useAtom(accentAtom);
  return (
    <SettingsPage>
      <SettingsSection>
        <SettingsRow
          data-setting="theme"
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
        <SettingsRow
          data-setting="accent"
          title="Accent color"
          description="Used for buttons, links, selected tabs and focus rings."
        >
          <ColorPicker
            allowNone={false}
            colors={ACCENT_COLORS}
            value={accent}
            onChange={(next) => next && setAccent(next as Accent)}
          />
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
