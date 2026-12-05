import { execFile } from "node:child_process";

export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

export class GitError extends Error {
  constructor(
    message: string,
    readonly result: GitResult,
  ) {
    super(message);
  }
}

/** Big enough for a large status or diff; diffs are cut further by the service. */
const MAX_BUFFER = 64 * 1024 * 1024;

/**
 * Runs the computer's Git (ADR-0042): never through a shell, never asking for anything on a
 * terminal (credentials come from the user's helpers or SSH agent, or the command fails), with
 * paths taken literally (no pathspec magic) and repository-configured fsmonitor commands off.
 */
export class GitCli {
  constructor(
    private readonly git: () => string | undefined,
    private readonly baseEnv: () => Record<string, string>,
  ) {}

  get available(): boolean {
    return this.git() !== undefined;
  }

  run(
    cwd: string,
    args: readonly string[],
    opts: { timeoutMs?: number; allowFailure?: boolean; magicPaths?: boolean } = {},
  ): Promise<GitResult> {
    const git = this.git();
    if (!git) return Promise.reject(new Error("Git isn't installed on this computer"));
    const env = {
      ...this.baseEnv(),
      GIT_TERMINAL_PROMPT: "0",
      GCM_INTERACTIVE: "never",
      GIT_ASKPASS: "",
      SSH_ASKPASS: "",
      GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? "ssh -o BatchMode=yes",
      // `stash --include-untracked` runs `git clean` with a `:/` pathspec, which literal mode breaks.
      GIT_LITERAL_PATHSPECS: opts.magicPaths ? "0" : "1",
      GIT_OPTIONAL_LOCKS: "0",
      LC_ALL: "C",
    };
    return new Promise((resolve, reject) => {
      execFile(
        git,
        ["-c", "core.fsmonitor=false", "-c", "core.quotepath=off", "-c", "color.ui=false", ...args],
        {
          cwd,
          env,
          windowsHide: true,
          maxBuffer: MAX_BUFFER,
          timeout: opts.timeoutMs ?? 60_000,
          encoding: "utf8",
        },
        (error, stdout, stderr) => {
          const code =
            error && typeof (error as { code?: unknown }).code === "number"
              ? (error as { code: number }).code
              : error
                ? -1
                : 0;
          const result = { code, stdout, stderr };
          if (error && (code === -1 || !opts.allowFailure)) {
            const killed = (error as { killed?: boolean }).killed;
            reject(
              new GitError(
                killed ? `git ${args[0]} took too long` : explain(stderr || error.message),
                result,
              ),
            );
          } else resolve(result);
        },
      );
    });
  }
}

/** Git's own message, cleaned up, with plain advice for the usual problems. */
export function explain(stderr: string): string {
  const text = stderr
    .split(/\r?\n/)
    .map((l) => l.replace(/^(fatal|error): /, "").trim())
    .filter((l) => l && !l.startsWith("hint:"))
    .join("\n");
  if (
    /terminal prompts disabled|could not read Username|Authentication failed|Permission denied \(publickey/i.test(
      stderr,
    )
  ) {
    return `Git couldn't sign in to the remote. Sign in on this computer (for GitHub, run "gh auth login" in a terminal) or set up an SSH key, then try again.\n\n${text}`;
  }
  if (/Please tell me who you are|empty ident name|unable to auto-detect email/i.test(stderr)) {
    return "Git needs your name and email for commits.";
  }
  return text || "Git failed";
}
