import {
  ActivityIcon,
  GlobeIcon,
  InfoIcon,
  KeyboardIcon,
  MonitorSmartphoneIcon,
  PaletteIcon,
  ScrollTextIcon,
  ArchiveIcon,
  GlobeLockIcon,
  ShieldIcon,
  SmartphoneIcon,
  UsersIcon,
  WrenchIcon,
  type LucideIcon,
} from "lucide-react";
import { Atom } from "effect/reactivity";
import { isMobileApp } from "../../lib/device/phone";
import { searchIndex, type SearchEntry } from "../../lib/settings-search";
import { appRegistry } from "../../lib/state/registry";

export type SettingsSectionId =
  | "appearance"
  | "shortcuts"
  | "members"
  | "roles"
  | "devices"
  | "phone-app"
  | "activity"
  | "tools"
  | "remote-access"
  | "logs"
  | "backups"
  | "domains"
  | "about";

export interface SettingsSectionMeta {
  id: SettingsSectionId;
  label: string;
  description: string;
  icon: LucideIcon;
}

export const SETTINGS_GROUPS: readonly {
  title: string;
  sections: readonly SettingsSectionMeta[];
}[] = [
  {
    title: "This device",
    sections: [
      {
        id: "appearance",
        label: "Appearance",
        description: "How SelfHost Helper looks on this device.",
        icon: PaletteIcon,
      },
      {
        id: "shortcuts",
        label: "Shortcuts",
        description: "Keys that get things done faster.",
        icon: KeyboardIcon,
      },
    ],
  },
  {
    title: "Workspace",
    sections: [
      {
        id: "members",
        label: "Members",
        description: "People who can use this workspace.",
        icon: UsersIcon,
      },
      {
        id: "roles",
        label: "Roles",
        description: "What each role lets people do. Higher roles come first.",
        icon: ShieldIcon,
      },
      {
        id: "devices",
        label: "Devices",
        description: "Computers and phones that can open this workspace.",
        icon: MonitorSmartphoneIcon,
      },
      {
        id: "phone-app",
        label: "Phone app",
        description: "Look after this workspace from an Android phone.",
        icon: SmartphoneIcon,
      },
      {
        id: "activity",
        label: "Activity",
        description: "Who did what in this workspace, newest first.",
        icon: ActivityIcon,
      },
    ],
  },
  {
    title: "Engine",
    sections: [
      {
        id: "tools",
        label: "Tools",
        description: "What's installed where the engine runs, and what it makes possible.",
        icon: WrenchIcon,
      },
      {
        id: "remote-access",
        label: "Remote access",
        description: "Let people on other computers use this workspace.",
        icon: GlobeIcon,
      },
      {
        id: "logs",
        label: "Logs",
        description: "How long apps' logs are kept.",
        icon: ScrollTextIcon,
      },
      {
        id: "backups",
        label: "Backups",
        description: "Save the workspace to a file, and restore it.",
        icon: ArchiveIcon,
      },
      {
        id: "domains",
        label: "Domains",
        description: "Ports and certificates for apps' own domains.",
        icon: GlobeLockIcon,
      },
    ],
  },
  {
    title: "",
    sections: [
      {
        id: "about",
        label: "About",
        description: "Versions and the computer this workspace runs on.",
        icon: InfoIcon,
      },
    ],
  },
];

export const SECTION_BY_ID = new Map(
  SETTINGS_GROUPS.flatMap((g) => g.sections).map((s) => [s.id, s] as const),
);

/** Every setting people can search for; `id` matches a `data-setting` attribute in its section. */
export const SETTINGS_SEARCH: readonly SearchEntry<SettingsSectionId>[] = [
  {
    id: "theme",
    title: "Color scheme",
    section: "appearance",
    terms: ["dark", "light", "mode", "system", "theme"],
  },
  {
    id: "accent",
    title: "Theme",
    section: "appearance",
    terms: ["color", "colour", "accent", "palette", "background", "custom theme", "primary"],
  },
  {
    id: "contrast",
    title: "Contrast",
    section: "appearance",
    terms: ["borders", "readability", "accessibility"],
  },
  {
    id: "fonts",
    title: "Fonts",
    section: "appearance",
    terms: ["font", "typography", "typeface", "code font", "monospace", "heading"],
  },
  {
    id: "text-size",
    title: "Text size",
    section: "appearance",
    terms: ["font size", "zoom", "scale", "bigger", "smaller"],
  },
  {
    id: "shortcuts",
    title: "Keyboard shortcuts",
    section: "shortcuts",
    terms: ["keys", "hotkeys", "keybindings"],
  },
  {
    id: "members",
    title: "Members",
    section: "members",
    terms: ["people", "users", "team", "remove"],
  },
  {
    id: "invite",
    title: "Invite someone",
    section: "members",
    terms: ["invite", "code", "add member", "join"],
  },
  { id: "roles", title: "Roles", section: "roles", terms: ["permissions", "access", "colors"] },
  { id: "new-role", title: "Create a role", section: "roles", terms: ["new role", "add role"] },
  {
    id: "devices",
    title: "Paired devices",
    section: "devices",
    terms: ["sign out", "computers", "sessions", "revoke"],
  },
  {
    id: "phone-app",
    title: "Get the phone app",
    section: "phone-app",
    terms: ["android", "mobile", "apk", "qr code", "download", "iphone"],
  },
  {
    id: "activity",
    title: "Activity log",
    section: "activity",
    terms: ["audit", "history", "events"],
  },
  {
    id: "features",
    title: "What works here",
    section: "tools",
    terms: ["docker", "git", "github", "kubernetes", "tunnels", "features", "install"],
  },
  {
    id: "tools",
    title: "Installed tools",
    section: "tools",
    terms: ["toolchain", "node", "pnpm", "npm", "cloudflared", "ripgrep", "check again"],
  },
  {
    id: "remote-tunnel",
    title: "Internet tunnel (Cloudflare)",
    section: "remote-access",
    terms: ["cloudflare", "tunnel", "internet", "anywhere", "nat", "invite", "remote"],
  },
  {
    id: "remote-subdomains",
    title: "Workspace domains & subdomains",
    section: "remote-access",
    terms: [
      "subdomains",
      "domain",
      "wildcard",
      "override",
      "api",
      "join",
      "hooks",
      "webhooks",
      "status",
      "apps",
    ],
  },
  {
    id: "remote-app-pattern",
    title: "Allowed app hostname pattern",
    section: "remote-access",
    terms: ["wildcard", "regex", "glob", "pattern", "hostname", "apps", "domain"],
  },
  {
    id: "remote-access",
    title: "Remote access",
    section: "remote-access",
    terms: ["https", "port", "network", "lan", "other computer", "fingerprint", "server"],
  },
  {
    id: "log-retention",
    title: "Log retention",
    section: "logs",
    terms: [
      "logs",
      "keep",
      "days",
      "size",
      "disk",
      "delete",
      "old",
      "compress",
      "storage",
      "limit",
    ],
  },
  {
    id: "backup-passphrase",
    title: "Backup passphrase",
    section: "backups",
    terms: ["password", "seal", "encrypt", "secret"],
  },
  {
    id: "backup-schedule",
    title: "Making backups",
    section: "backups",
    terms: ["backup", "daily", "schedule", "automatic", "keep", "snapshot", "save"],
  },
  {
    id: "backup-list",
    title: "Restore a backup",
    section: "backups",
    terms: ["restore", "recover", "download", "file", "move", "migrate", "disaster", "postgres"],
  },
  {
    id: "domain-ports",
    title: "Domains and HTTPS",
    section: "domains",
    terms: [
      "domain",
      "https",
      "ssl",
      "tls",
      "certificate",
      "caddy",
      "port",
      "80",
      "443",
      "lets encrypt",
    ],
  },
  {
    id: "log-download",
    title: "Download logs",
    section: "logs",
    terms: ["export", "save", "console", "ndjson", "text", "file"],
  },
  {
    id: "version",
    title: "Engine version",
    section: "about",
    terms: ["about", "version", "api", "platform"],
  },
  {
    id: "updates",
    title: "Updates",
    section: "about",
    terms: ["update", "upgrade", "new version", "check for updates", "restart", "download"],
  },
  {
    id: "v0-import",
    title: "Apps from v0",
    section: "about",
    terms: ["v0", "import", "old version", "migrate", "bring over", "previous"],
  },
];

/**
 * Not in the Android app: it has no keyboard to press them on, never had v0's apps, and is the
 * phone app.
 */
const NOT_ON_MOBILE = new Set<string>(["shortcuts", "v0-import", "phone-app"]);

/** The groups of sections to show here. */
export function settingsGroups(mobile = isMobileApp()): typeof SETTINGS_GROUPS {
  if (!mobile) return SETTINGS_GROUPS;
  return SETTINGS_GROUPS.map((g) => ({
    ...g,
    sections: g.sections.filter((s) => !NOT_ON_MOBILE.has(s.id)),
  }));
}

/** Settings matching a query: every word must appear in the title, section or search terms. */
export function searchSettings(query: string, mobile = isMobileApp()) {
  const settings = mobile
    ? SETTINGS_SEARCH.filter((s) => !NOT_ON_MOBILE.has(s.id))
    : SETTINGS_SEARCH;
  return searchIndex(settings, (id) => SECTION_BY_ID.get(id)?.label ?? "", query);
}

interface SettingsState {
  open: boolean;
  /** On phones, where the sections and a section are separate screens: the sections show. */
  list: boolean;
  section: SettingsSectionId;
  /** A setting to scroll to and highlight once the section shows. */
  target: string | null;
}

/** The settings pop-up (design: T3 Code): open state, section and highlighted setting. */
export const settingsAtom = Atom.make<SettingsState>({
  open: false,
  list: true,
  section: "appearance",
  target: null,
}).pipe(Atom.keepAlive, Atom.withLabel("settings"));

export function openSettings(section?: SettingsSectionId, target: string | null = null) {
  const current = appRegistry.get(settingsAtom);
  appRegistry.set(settingsAtom, {
    open: true,
    list: section === undefined,
    section: section ?? current.section,
    target,
  });
}

/** On phones: from a section back to the list of them. */
export function showSettingsList() {
  appRegistry.set(settingsAtom, { ...appRegistry.get(settingsAtom), list: true, target: null });
}

export function closeSettings() {
  appRegistry.set(settingsAtom, { ...appRegistry.get(settingsAtom), open: false, target: null });
}
