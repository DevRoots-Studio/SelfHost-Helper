import { Fragment } from "react";
import { Kbd, SettingsRow, SettingsSection } from "../../../components/ui";
import { isMac } from "../../../lib/platform";
import { EDITOR_SHORTCUTS } from "../../projects/project/code/code-tab";
import { SettingsPage } from "../settings-dialog";

const GENERAL: readonly { keys: readonly string[]; label: string }[] = [
  { keys: ["Mod", ","], label: "Open settings" },
  { keys: ["Mod", "B"], label: "Show or hide the sidebar" },
  { keys: ["Mod", "N"], label: "Add an app" },
  {
    keys: ["Mod", "1…6"],
    label: "Go to an app's Overview, Console, Code, Git, Tunnel or Deployments",
  },
  { keys: ["Esc"], label: "Close a pop-up" },
];

const CONSOLE: readonly { keys: readonly string[]; label: string }[] = [
  { keys: ["↑ ↓"], label: "Previous and next command" },
  { keys: ["Ctrl", "C"], label: "Stop the running command" },
];

function Keys({ keys }: { keys: readonly string[] }) {
  const mac = isMac();
  return (
    <span className="flex items-center gap-1">
      {keys.map((k, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="text-xs text-muted-foreground">+</span>}
          <Kbd className="h-6 min-w-6 px-1.5 text-xs">{k === "Mod" ? (mac ? "⌘" : "Ctrl") : k}</Kbd>
        </Fragment>
      ))}
    </span>
  );
}

export function ShortcutsSettings() {
  return (
    <SettingsPage>
      <SettingsSection title="Anywhere" data-setting="shortcuts">
        {GENERAL.map((s) => (
          <SettingsRow key={s.label} title={s.label} control={<Keys keys={s.keys} />} />
        ))}
      </SettingsSection>
      <SettingsSection title="Console">
        {CONSOLE.map((s) => (
          <SettingsRow key={s.label} title={s.label} control={<Keys keys={s.keys} />} />
        ))}
      </SettingsSection>
      <SettingsSection
        title="Code editor"
        description="The same keys as VS Code. In the Code tab, Ctrl/⌘+B and Ctrl/⌘+N act on files."
      >
        {EDITOR_SHORTCUTS.map((s) => (
          <SettingsRow key={s.label} title={s.label} control={<Keys keys={s.keys} />} />
        ))}
      </SettingsSection>
    </SettingsPage>
  );
}
