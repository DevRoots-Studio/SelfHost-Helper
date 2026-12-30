/** Shell completion script generator for Bash, Zsh, Fish, and PowerShell. */
import { UsageError } from "../core/args.js";
import type { CliContext } from "../core/context.js";

export const COMMAND_SUBCOMMANDS: Record<string, readonly string[]> = {
  ui: [],
  top: [],
  login: [],
  join: [],
  whoami: [],
  workspace: ["list", "current", "use", "rename", "remove", "join"],
  apps: [
    "list",
    "info",
    "detect",
    "add",
    "update",
    "config",
    "remove",
    "deploy",
    "stop",
    "restart",
    "deployments",
  ],
  deploy: [],
  deployments: [],
  groups: ["list", "create", "update", "delete"],
  db: ["engines", "create", "connect"],
  env: ["list", "get", "set", "unset", "import"],
  logs: ["export", "retention"],
  stats: ["history"],
  exec: [],
  terminal: ["run", "sessions", "kill", "clear"],
  files: ["ls", "cat", "write", "mkdir", "touch", "mv", "rm", "search"],
  git: [
    "status",
    "diff",
    "log",
    "init",
    "stage",
    "unstage",
    "discard",
    "commit",
    "identity",
    "branches",
    "checkout",
    "branch-delete",
    "fetch",
    "pull",
    "push",
    "abort",
    "stash",
    "tag",
    "remote",
    "clone",
  ],
  tunnel: ["status", "start", "stop", "remove"],
  domains: ["list", "add", "remove", "settings"],
  automation: ["status", "git", "schedule", "webhook", "check", "deploy-pending"],
  backups: ["list", "create", "download", "remove", "passphrase", "settings", "restore"],
  remote: ["status", "enable", "disable", "tunnel", "subdomains"],
  members: ["list", "set-roles", "remove"],
  roles: ["list", "create", "update", "delete", "permissions"],
  invites: ["list", "create", "revoke"],
  devices: ["list", "revoke"],
  audit: [],
  events: [],
  examples: ["list", "start", "status", "complete"],
  status: [],
  pair: [],
  tools: [],
  completion: ["bash", "zsh", "fish", "powershell"],
  help: [],
  install: [],
  uninstall: [],
  update: [],
  start: [],
  stop: [],
  serve: [],
};

const GLOBAL_OPTS = [
  "--workspace",
  "-w",
  "--pipe",
  "--json",
  "--no-color",
  "--help",
  "-h",
  "--version",
  "-v",
];

export function generateCompletion(shell: string): string {
  const topCommands = Object.keys(COMMAND_SUBCOMMANDS).join(" ");
  const globalOpts = GLOBAL_OPTS.join(" ");

  switch (shell) {
    case "bash": {
      const cases = Object.entries(COMMAND_SUBCOMMANDS)
        .filter(([, subs]) => subs.length > 0)
        .map(
          ([cmd, subs]) =>
            `    ${cmd}) COMPREPLY=( $(compgen -W "${subs.join(" ")}" -- "$cur") ); return ;;`,
        )
        .join("\n");
      return `# selfhost bash completion
# Add to ~/.bashrc: eval "$(selfhost completion bash)"

_selfhost_completions() {
  local cur prev cmd
  COMPREPLY=()
  cur="\${COMP_WORDS[COMP_CWORD]}"
  prev="\${COMP_WORDS[COMP_CWORD-1]}"

  if [[ "$cur" == -* ]]; then
    COMPREPLY=( $(compgen -W "${globalOpts}" -- "$cur") )
    return
  fi

  if [[ $COMP_CWORD -eq 1 ]]; then
    COMPREPLY=( $(compgen -W "${topCommands}" -- "$cur") )
    return
  fi

  cmd="\${COMP_WORDS[1]}"
  case "$cmd" in
${cases}
    help) COMPREPLY=( $(compgen -W "${topCommands}" -- "$cur") ); return ;;
  esac
}

complete -F _selfhost_completions selfhost
`;
    }

    case "zsh": {
      const cases = Object.entries(COMMAND_SUBCOMMANDS)
        .filter(([, subs]) => subs.length > 0)
        .map(
          ([cmd, subs]) =>
            `    ${cmd}) _values 'subcommand' ${subs.map((s) => `'${s}'`).join(" ")} ;;`,
        )
        .join("\n");
      return `#compdef selfhost
# selfhost zsh completion
# Add to ~/.zshrc: eval "$(selfhost completion zsh)"

_selfhost() {
  local -a commands
  commands=(
${Object.keys(COMMAND_SUBCOMMANDS)
  .map((c) => `    '${c}:${c} command'`)
  .join("\n")}
  )

  if (( CURRENT == 2 )); then
    _describe 'command' commands
    return
  fi

  case "$words[2]" in
${cases}
    help) _describe 'command' commands ;;
  esac
}

compdef _selfhost selfhost
`;
    }

    case "fish": {
      const lines = [
        "# selfhost fish completion",
        "# Save to ~/.config/fish/completions/selfhost.fish",
        "",
        ...Object.keys(COMMAND_SUBCOMMANDS).map(
          (cmd) => `complete -c selfhost -n "__fish_use_subcommand" -a "${cmd}"`,
        ),
        "",
        ...Object.entries(COMMAND_SUBCOMMANDS).flatMap(([cmd, subs]) =>
          subs.map(
            (sub) =>
              `complete -c selfhost -n "__fish_seen_subcommand_from ${cmd}; and not __fish_seen_subcommand_from ${subs.join(" ")}" -a "${sub}"`,
          ),
        ),
        "",
        "complete -c selfhost -s w -l workspace -d 'Target saved workspace'",
        "complete -c selfhost -l pipe -d 'Local daemon pipe/socket path'",
        "complete -c selfhost -l json -d 'Output JSON'",
        "complete -c selfhost -l no-color -d 'Disable ANSI colors'",
        "complete -c selfhost -s h -l help -d 'Show help'",
        "complete -c selfhost -s v -l version -d 'Show version'",
      ];
      return `${lines.join("\n")}\n`;
    }

    case "powershell":
    case "pwsh": {
      const subMapEntries = Object.entries(COMMAND_SUBCOMMANDS)
        .filter(([, subs]) => subs.length > 0)
        .map(([cmd, subs]) => `    '${cmd}' = @(${subs.map((s) => `'${s}'`).join(", ")})`)
        .join("\n");
      return `# selfhost PowerShell completion
# Add to $PROFILE: selfhost completion powershell | Out-String | Invoke-Expression

Register-ArgumentCompleter -Native -CommandName selfhost -ScriptBlock {
  param($wordToComplete, $commandAst, $cursorPosition)
  $tokens = $commandAst.ToString().Trim() -split '\\s+'
  $top = @(${Object.keys(COMMAND_SUBCOMMANDS)
    .map((c) => `'${c}'`)
    .join(", ")})
  $subs = @{
${subMapEntries}
  }
  $globals = @(${GLOBAL_OPTS.map((o) => `'${o}'`).join(", ")})

  if ($wordToComplete -like '-*') {
    $globals | Where-Object { $_ -like "$wordToComplete*" } | ForEach-Object {
      [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterName', $_)
    }
    return
  }

  $cmdIndex = 1
  if ($tokens.Count -le 1 -or ($tokens.Count -eq 2 -and $wordToComplete -ne '')) {
    $top | Where-Object { $_ -like "$wordToComplete*" } | ForEach-Object {
      [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_)
    }
    return
  }

  $cmd = $tokens[$cmdIndex]
  if ($cmd -eq 'help') {
    $top | Where-Object { $_ -like "$wordToComplete*" } | ForEach-Object {
      [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_)
    }
    return
  }
  if ($subs.ContainsKey($cmd)) {
    $subs[$cmd] | Where-Object { $_ -like "$wordToComplete*" } | ForEach-Object {
      [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_)
    }
  }
}
`;
    }

    default:
      throw new UsageError(
        `Unsupported shell "${shell}". Supported shells: bash, zsh, fish, powershell.`,
      );
  }
}

/** `selfhost completion <bash|zsh|fish|powershell>` */
export async function runCompletionCommand(
  ctx: CliContext,
  argv: readonly string[],
): Promise<number> {
  const [shell] = argv;
  if (!shell) {
    throw new UsageError("Usage: selfhost completion <bash|zsh|fish|powershell>");
  }
  const script = generateCompletion(shell.toLowerCase());
  ctx.out.log(script.trimEnd());
  return 0;
}
