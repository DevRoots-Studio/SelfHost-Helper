import { DANGEROUS_PERMISSIONS, type PermissionName } from "@selfhost/contracts";

/** Plain-language names for permissions, grouped for the role editor (07-identity-and-permissions). */
export const PERMISSION_GROUPS: readonly {
  title: string;
  items: readonly { name: PermissionName; label: string; description: string }[];
}[] = [
  {
    title: "Workspace",
    items: [
      {
        name: "ADMINISTRATOR",
        label: "Administrator",
        description: "Everything, including what's added later.",
      },
      {
        name: "MANAGE_WORKSPACE",
        label: "Manage workspace",
        description: "Change workspace settings.",
      },
      {
        name: "MANAGE_MEMBERS",
        label: "Manage members",
        description: "Invite and remove people, sign out devices.",
      },
      {
        name: "MANAGE_ROLES",
        label: "Manage roles",
        description: "Create and edit roles below their own.",
      },
      { name: "VIEW_AUDIT_LOG", label: "See activity", description: "Read who did what." },
    ],
  },
  {
    title: "Apps",
    items: [
      { name: "PROJECT_VIEW", label: "See apps", description: "See apps and their status." },
      { name: "PROJECT_CREATE", label: "Add apps", description: "Add new apps from a folder." },
      { name: "PROJECT_EDIT", label: "Edit apps", description: "Rename and restyle apps." },
      {
        name: "PROJECT_DELETE",
        label: "Remove apps",
        description: "Remove apps and their history.",
      },
      { name: "SERVICE_CONTROL", label: "Start and stop", description: "Stop and restart apps." },
      { name: "SERVICE_DEPLOY", label: "Deploy", description: "Start new versions of apps." },
      {
        name: "SERVICE_EDIT_COMMANDS",
        label: "Edit commands",
        description: "Change how apps install, build and start.",
      },
      { name: "LOGS_VIEW", label: "See logs", description: "Read app output." },
      { name: "METRICS_VIEW", label: "See resources", description: "See CPU and memory use." },
    ],
  },
  {
    title: "Settings and secrets",
    items: [
      {
        name: "ENV_VIEW",
        label: "See settings",
        description: "See app settings (secrets stay hidden).",
      },
      { name: "ENV_EDIT", label: "Edit settings", description: "Change app settings." },
      {
        name: "SECRETS_READ",
        label: "Read secrets",
        description: "See the values of secret settings.",
      },
    ],
  },
  {
    title: "Code and console",
    items: [
      { name: "FILES_READ", label: "Read files", description: "Browse and open an app's files." },
      {
        name: "FILES_WRITE",
        label: "Edit files",
        description: "Change, add and delete an app's files.",
      },
      { name: "GIT_READ", label: "See git", description: "See branches and changes." },
      { name: "GIT_WRITE", label: "Use git", description: "Commit, pull and push." },
      {
        name: "TERMINAL_OPEN",
        label: "Use the console",
        description: "Run commands on the computer the app runs on.",
      },
    ],
  },
  {
    title: "Going online",
    items: [
      {
        name: "EXPOSURE_VIEW",
        label: "See public addresses",
        description: "See tunnels and domains.",
      },
      {
        name: "EXPOSURE_MANAGE",
        label: "Put apps online",
        description: "Start and stop Cloudflare tunnels.",
      },
    ],
  },
  {
    title: "Maintenance",
    items: [
      { name: "BACKUPS_MANAGE", label: "Backups", description: "Make and restore backups." },
      { name: "SCHEDULES_MANAGE", label: "Schedules", description: "Run things on a schedule." },
      {
        name: "RUNTIMES_MANAGE",
        label: "Runtimes",
        description: "Install Node.js and other runtimes.",
      },
      { name: "TOOLS_MANAGE", label: "Tools", description: "Install helper tools." },
      {
        name: "NOTIFICATIONS_MANAGE",
        label: "Notifications",
        description: "Choose where alerts go.",
      },
      { name: "DAEMON_UPDATE", label: "Update the engine", description: "Install engine updates." },
    ],
  },
];

export const isDangerous = (name: PermissionName) => DANGEROUS_PERMISSIONS.includes(name);

/** Hex colors for roles (the API stores role colors as hex). */
export const ROLE_COLORS = [
  { key: "#64748b", label: "Slate", value: "#64748b" },
  { key: "#dc2626", label: "Red", value: "#dc2626" },
  { key: "#ea580c", label: "Orange", value: "#ea580c" },
  { key: "#d97706", label: "Amber", value: "#d97706" },
  { key: "#65a30d", label: "Lime", value: "#65a30d" },
  { key: "#16a34a", label: "Green", value: "#16a34a" },
  { key: "#0d9488", label: "Teal", value: "#0d9488" },
  { key: "#0284c7", label: "Sky", value: "#0284c7" },
  { key: "#2563eb", label: "Blue", value: "#2563eb" },
  { key: "#4f46e5", label: "Indigo", value: "#4f46e5" },
  { key: "#7c3aed", label: "Violet", value: "#7c3aed" },
  { key: "#c026d3", label: "Fuchsia", value: "#c026d3" },
  { key: "#db2777", label: "Pink", value: "#db2777" },
  { key: "#e11d48", label: "Rose", value: "#e11d48" },
] as const;
