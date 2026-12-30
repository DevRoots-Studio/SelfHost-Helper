import {
  CalendarSyncIcon,
  KeyRoundIcon,
  PlayCircleIcon,
  SlidersHorizontalIcon,
  TerminalSquareIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from "lucide-react";
import type { AppSettingsSection } from "./app-settings-state";

export interface AppSettingsSectionMeta {
  id: AppSettingsSection;
  label: string;
  description: string;
  icon: LucideIcon;
  terms: string;
}

export const APP_SETTINGS_SECTIONS: readonly AppSettingsSectionMeta[] = [
  {
    id: "general",
    label: "General",
    description: "Name, color and icon.",
    icon: SlidersHorizontalIcon,
    terms: "name rename color colour icon look",
  },
  {
    id: "running",
    label: "Running",
    description: "Restarts, starting with the computer, folder, port, and public access.",
    icon: PlayCircleIcon,
    terms:
      "restart crash autostart start with computer boot folder path port tunnel domain subdomain public",
  },
  {
    id: "commands",
    label: "Commands",
    description:
      "What your app needs, and what installs, builds and starts it. Changes apply the next time it starts.",
    icon: TerminalSquareIcon,
    terms:
      "commands install build start run script npm working folder workdir static files output steps runtime language version java node python go dotnet ruby php rust port tcp http game server answers time to start timeout",
  },
  {
    id: "automation",
    label: "Automatic deployments",
    description: "Deploy new commits from Git by themselves, or redeploy the app on a schedule.",
    icon: CalendarSyncIcon,
    terms:
      "automatic deploy git push pull branch commits webhook schedule cron daily weekly nightly redeploy",
  },
  {
    id: "environment",
    label: "Environment",
    description:
      "Values your app reads from its environment. Changes apply the next time it starts. PORT is set for you.",
    icon: KeyRoundIcon,
    terms: "environment variables env secrets keys api token config",
  },
  {
    id: "danger",
    label: "Danger zone",
    description: "Remove this app from SelfHost Helper.",
    icon: TriangleAlertIcon,
    terms: "remove delete uninstall forget",
  },
];

export const APP_SECTION_BY_ID = new Map(APP_SETTINGS_SECTIONS.map((s) => [s.id, s] as const));
