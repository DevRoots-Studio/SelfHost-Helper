import {
  COMMAND_HELP,
  HELP,
  runAppsCommand,
  runAuditCommand,
  runAutomationCommand,
  runBackupsCommand,
  runCompletionCommand,
  runDatabasesCommand,
  runDeployCommand,
  runDeploymentsCommand,
  runDevicesCommand,
  runDomainsCommand,
  runEnvCommand,
  runEventsCommand,
  runExamplesCommand,
  runExecCommand,
  runFilesCommand,
  runGitCommand,
  runGroupsCommand,
  runInvitesCommand,
  runJoinCommand,
  runLoginCommand,
  runLogsCommand,
  runMembersCommand,
  runPairCommand,
  runRemoteCommand,
  runRolesCommand,
  runStatsCommand,
  runStatusCommand,
  runTerminalCommand,
  runToolsCommand,
  runTunnelCommand,
  runUiCommand,
  runWhoamiCommand,
  runWorkspaceCommand,
  type Output,
} from "./commands/index.js";
import { extractGlobalFlags } from "./core/args.js";
import { createCliContext, handleCommandError, type PromptAdapter } from "./core/context.js";
import { CliSessionManager, type TransportFactory } from "./session/client.js";
import { defaultCliConfigDir } from "./session/paths.js";
import { CliVault, type KeychainAdapter } from "./session/vault.js";

const defaultOut: Output = {
  log: (line) => console.log(line),
  error: (line) => console.error(line),
};

const ALIASES: Record<string, string> = {
  ws: "workspace",
  workspaces: "workspace",
  app: "apps",
  projects: "apps",
  project: "apps",
  categories: "groups",
  category: "groups",
  group: "groups",
  databases: "db",
  database: "db",
  backup: "backups",
  domain: "domains",
  tunnels: "tunnel",
  file: "files",
  member: "members",
  role: "roles",
  invite: "invites",
  device: "devices",
  onboarding: "examples",
  example: "examples",
  top: "ui",
  tui: "ui",
  dashboard: "ui",
  completions: "completion",
};

function canonicalCommand(cmd: string): string {
  return ALIASES[cmd] ?? cmd;
}

export interface RunCliOptions {
  out?: Output;
  configDir?: string;
  transport?: TransportFactory;
  keychain?: KeychainAdapter | null;
  prompt?: PromptAdapter;
  isTTY?: boolean;
}

/**
 * The `selfhost` command line: `selfhost` under Node (main.ts), or bundled inside the single-file
 * engine (`apps/engine`). Resolves with the process exit code.
 */
export async function runCli(
  argv: string[],
  version: string,
  opts: RunCliOptions = {},
): Promise<number> {
  const out = opts.out ?? defaultOut;
  let globals;
  let rest: string[];
  try {
    ({ globals, rest } = extractGlobalFlags(argv));
  } catch (error) {
    return handleCommandError(error, out, argv.includes("--json"));
  }

  if (globals.version && rest.length === 0) {
    out.log(version);
    return 0;
  }

  const [rawCommand, ...subArgs] = rest;

  if (rawCommand === "help") {
    const topic = subArgs[0] ? canonicalCommand(subArgs[0]) : undefined;
    if (topic && COMMAND_HELP[topic]) {
      out.log(COMMAND_HELP[topic]);
      return 0;
    }
    if (topic) {
      out.error(`No help available for "${subArgs[0]}". Run "selfhost --help".`);
      return 1;
    }
    out.log(HELP);
    return 0;
  }

  if (!rawCommand) {
    out.log(HELP);
    return globals.help ? 0 : 1;
  }

  const command = canonicalCommand(rawCommand);
  if (globals.help) {
    out.log(COMMAND_HELP[command] ?? HELP);
    return 0;
  }

  const vault = new CliVault({
    configDir: opts.configDir ?? defaultCliConfigDir(),
    keychain: opts.keychain,
  });
  const sessions = new CliSessionManager(vault, opts.transport);
  const ctx = createCliContext({
    version,
    globals,
    out,
    sessions,
    prompt: opts.prompt,
    isTTY: opts.isTTY,
  });

  try {
    switch (command) {
      case "status":
        return await runStatusCommand(ctx);
      case "pair":
        return await runPairCommand(ctx);
      case "tools":
        return await runToolsCommand(ctx, subArgs);
      case "login":
        return await runLoginCommand(ctx, subArgs);
      case "join":
        return await runJoinCommand(ctx, subArgs);
      case "whoami":
        return await runWhoamiCommand(ctx);
      case "workspace":
        return await runWorkspaceCommand(ctx, subArgs);
      case "apps":
        return await runAppsCommand(ctx, subArgs);
      case "deploy":
        return await runDeployCommand(ctx, subArgs);
      case "deployments":
        return await runDeploymentsCommand(ctx, subArgs);
      case "groups":
        return await runGroupsCommand(ctx, subArgs);
      case "db":
        return await runDatabasesCommand(ctx, subArgs);
      case "env":
        return await runEnvCommand(ctx, subArgs);
      case "logs":
        return await runLogsCommand(ctx, subArgs);
      case "stats":
        return await runStatsCommand(ctx, subArgs);
      case "exec":
        return await runExecCommand(ctx, subArgs);
      case "terminal":
        return await runTerminalCommand(ctx, subArgs);
      case "files":
        return await runFilesCommand(ctx, subArgs);
      case "git":
        return await runGitCommand(ctx, subArgs);
      case "tunnel":
        return await runTunnelCommand(ctx, subArgs);
      case "domains":
        return await runDomainsCommand(ctx, subArgs);
      case "automation":
        return await runAutomationCommand(ctx, subArgs);
      case "backups":
        return await runBackupsCommand(ctx, subArgs);
      case "remote":
        return await runRemoteCommand(ctx, subArgs);
      case "members":
        return await runMembersCommand(ctx, subArgs);
      case "roles":
        return await runRolesCommand(ctx, subArgs);
      case "invites":
        return await runInvitesCommand(ctx, subArgs);
      case "devices":
        return await runDevicesCommand(ctx, subArgs);
      case "audit":
        return await runAuditCommand(ctx, subArgs);
      case "events":
        return await runEventsCommand(ctx);
      case "examples":
        return await runExamplesCommand(ctx, subArgs);
      case "ui":
        return await runUiCommand(ctx);
      case "completion":
        return await runCompletionCommand(ctx, subArgs);
      default:
        out.error(`Unknown command "${rawCommand}". Run "selfhost --help".`);
        return 1;
    }
  } catch (error) {
    return handleCommandError(error, out, globals.json);
  }
}
