import { searchIndex, type SearchEntry } from "../../../lib/settings-search";
import { APP_SECTION_BY_ID } from "./app-settings-sections";
import type { AppSettingsSection } from "./app-settings-state";

type Entry = SearchEntry<AppSettingsSection>;

/** Every setting in an app's settings; `id` matches a `data-setting` attribute on its row. */
export const APP_SETTINGS_SEARCH: readonly Entry[] = [
  { id: "name", title: "Name", section: "general", terms: ["rename", "title", "label"] },
  { id: "color", title: "Color", section: "general", terms: ["colour", "accent", "tint"] },
  { id: "icon", title: "Icon", section: "general", terms: ["logo", "picture", "image", "emoji"] },
  {
    id: "restarts",
    title: "Restart",
    section: "running",
    terms: ["restart policy", "crash", "crashes", "always", "never", "on failure", "recover"],
  },
  {
    id: "autostart",
    title: "Start with the computer",
    section: "running",
    terms: ["autostart", "boot", "startup", "login", "launch", "automatically"],
  },
  {
    id: "runtime",
    title: "Runs on",
    section: "running",
    terms: ["docker", "container", "native", "this computer", "runtime", "driver"],
  },
  {
    id: "cpu-limit",
    title: "CPU limit",
    section: "running",
    terms: ["cpu", "cores", "processor", "docker", "limits", "resources"],
  },
  {
    id: "memory-limit",
    title: "Memory limit",
    section: "running",
    terms: ["memory", "ram", "mb", "gb", "docker", "limits", "resources", "out of memory"],
  },
  {
    id: "folder",
    title: "Folder",
    section: "running",
    terms: ["path", "directory", "location", "where", "copy path", "source"],
  },
  {
    id: "port",
    title: "Port",
    section: "running",
    terms: ["PORT", "listen", "listening", "address", "localhost", "network"],
  },
  {
    id: "public-access",
    title: "Tunnel & domains",
    section: "running",
    terms: [
      "tunnel",
      "domain",
      "domains",
      "subdomain",
      "wildcard",
      "cloudflare",
      "https",
      "public",
      "url",
      "exposure",
    ],
  },
  {
    id: "install",
    title: "Install steps",
    section: "commands",
    terms: ["install", "dependencies", "npm install", "pnpm install", "setup", "prepare"],
  },
  {
    id: "build",
    title: "Build steps",
    section: "commands",
    terms: ["build", "compile", "npm run build", "bundle"],
  },
  {
    id: "start",
    title: "Start command",
    section: "commands",
    terms: ["start", "run", "command", "script", "npm start", "launch", "entry point"],
  },
  {
    id: "static-output",
    title: "Static files folder",
    section: "commands",
    terms: ["static", "site", "dist", "output", "public", "built files", "html"],
  },
  {
    id: "workdir",
    title: "Working folder",
    section: "commands",
    terms: ["workdir", "working directory", "cwd", "subfolder", "monorepo", "directory"],
  },
  {
    id: "git-deploy",
    title: "New commits on Git",
    section: "automation",
    // Its branch and interval rows show only once it's on, so this row stands for them too.
    terms: [
      "push to deploy",
      "auto deploy",
      "git",
      "pull",
      "commits",
      "remote",
      "github",
      "branch",
      "upstream",
      "poll",
      "how often",
      "webhook",
      "hook",
      "instant",
      "gitlab",
      "gitea",
      "secret",
    ],
  },
  {
    id: "schedule",
    title: "Redeploy on a schedule",
    section: "automation",
    terms: ["schedule", "cron", "daily", "weekly", "nightly", "redeploy", "restart", "timer"],
  },
  {
    id: "connect-database",
    title: "Connect a database",
    section: "environment",
    terms: [
      "database",
      "postgres",
      "mysql",
      "mariadb",
      "redis",
      "mongodb",
      "database_url",
      "connect",
    ],
  },
  {
    id: "remove-data",
    title: "Delete its data too",
    section: "danger",
    terms: ["database", "volume", "data", "delete", "wipe"],
  },
  {
    id: "env",
    title: "Environment variables",
    section: "environment",
    terms: ["env", "variables", "secrets", ".env", "keys", "api key", "token", "config", "secret"],
  },
  {
    id: "remove",
    title: "Remove this app",
    section: "danger",
    terms: ["delete", "uninstall", "forget", "destroy", "get rid of"],
  },
];

/** What the open app shows, which decides the rows that exist to jump to. */
export interface AppSearchContext {
  /** The app has a service (its Running and Commands sections have content). */
  hasService: boolean;
  /** The service has a port setting. */
  hasPort: boolean;
  /** Runs in Docker, which is when CPU and memory limits are shown. */
  docker: boolean;
  /** The saved commands: none, a start command, or a static site. */
  plan: "none" | "start" | "static";
  /** May see environment variables. */
  canViewEnv: boolean;
  /** May remove the app. */
  canRemove: boolean;
  /** May edit settings (connecting a database adds one). */
  canEditEnv?: boolean;
  /** May see tunnel and domain settings. */
  canViewExposure?: boolean;
  /** The app is itself a database (ADR-0053). */
  database?: boolean;
}

/** The settings this app actually shows. */
export function appSettingsIndex(ctx: AppSearchContext): readonly Entry[] {
  return APP_SETTINGS_SEARCH.filter((e) => {
    switch (e.id) {
      case "restarts":
      case "autostart":
      case "runtime":
      case "folder":
        return ctx.hasService;
      case "cpu-limit":
      case "memory-limit":
        return ctx.hasService && ctx.docker;
      case "port":
        return ctx.hasService && ctx.hasPort;
      case "public-access":
        return ctx.hasService && ctx.hasPort && !!ctx.canViewExposure;
      case "install":
      case "build":
      case "workdir":
        return ctx.hasService && ctx.plan !== "none";
      case "start":
        return ctx.hasService && ctx.plan === "start";
      case "static-output":
        return ctx.hasService && ctx.plan === "static";
      case "git-deploy":
      case "schedule":
        return ctx.hasService;
      case "env":
        return ctx.hasService && ctx.canViewEnv;
      case "connect-database":
        return ctx.hasService && !!ctx.canEditEnv && !ctx.database;
      case "remove-data":
        return ctx.canRemove && !!ctx.database;
      case "remove":
        return ctx.canRemove;
      default:
        return true;
    }
  });
}

/** Settings matching a query, in the order the dialog shows them. */
export function searchAppSettings(index: readonly Entry[], query: string) {
  return searchIndex(index, (id) => APP_SECTION_BY_ID.get(id)?.label ?? "", query);
}
