import { Fragment } from "react";
import { SettingsRow, SettingsSection } from "../../../components/ui";
import { isMac } from "../../../lib/platform";
import { SettingsPage } from "../settings-dialog";

const SHORTCUTS: readonly { keys: readonly string[]; label: string; where: string }[] = [
  { keys: ["Mod", ","], label: "Open settings", where: "Anywhere" },
  { keys: ["Mod", "B"], label: "Show or hide the sidebar", where: "Anywhere" },
  { keys: ["Mod", "N"], label: "Add an app", where: "Anywhere" },
  { keys: ["Mod", "S"], label: "Save the open file", where: "Code" },
  { keys: ["Mod", "F"], label: "Find in the open file", where: "Code" },
  { keys: ["↑"], label: "Previous command", where: "Console" },
  { keys: ["Ctrl", "C"], label: "Stop the running command", where: "Console" },
  { keys: ["Esc"], label: "Close a pop-up", where: "Anywhere" },
];

function Keys({ keys }: { keys: readonly string[] }) {
  const mac = isMac();
  return (
    <span className="flex items-center gap-1">
      {keys.map((k, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="text-xs text-muted-foreground">+</span>}
          <kbd className="inline-flex h-6 min-w-6 items-center justify-center rounded-md border border-border bg-background px-1.5 font-sans text-xs font-medium text-muted-foreground shadow-xs/5">
            {k === "Mod" ? (mac ? "⌘" : "Ctrl") : k}
          </kbd>
        </Fragment>
      ))}
    </span>
  );
}

export function ShortcutsSettings() {
  return (
    <SettingsPage>
      <SettingsSection>
        {SHORTCUTS.map((s, i) => (
          <SettingsRow
            key={s.label}
            data-setting={i === 0 ? "shortcuts" : undefined}
            title={s.label}
            description={s.where}
            control={<Keys keys={s.keys} />}
          />
        ))}
      </SettingsSection>
    </SettingsPage>
  );
}
