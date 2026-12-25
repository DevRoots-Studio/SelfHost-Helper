/** Shared execution context passed to every CLI command. */
import readline from "node:readline";
import type { DaemonClient } from "@selfhost/client-sdk";
import type { Output } from "../commands/output.js";
import { UsageError, type GlobalFlags } from "./args.js";
import { createStyle, type Style } from "./format.js";
import { AuthError, CliSessionManager } from "../session/client.js";
import type { SavedWorkspace } from "../session/vault.js";

export interface PromptAdapter {
  readonly isTTY: boolean;
  ask(question: string): Promise<string>;
  askSecret(question: string): Promise<string>;
  confirm(question: string): Promise<boolean>;
  readStdin(): Promise<string>;
}

export function createStdPrompt(): PromptAdapter {
  return {
    get isTTY() {
      return Boolean(process.stdin.isTTY && process.stdout.isTTY);
    },
    async ask(question: string): Promise<string> {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      try {
        return await new Promise<string>((resolve) => rl.question(question, resolve));
      } finally {
        rl.close();
      }
    },
    async askSecret(question: string): Promise<string> {
      if (!process.stdin.isTTY) {
        return (await this.readStdin()).trim();
      }
      process.stdout.write(question);
      return await new Promise<string>((resolve, reject) => {
        const stdin = process.stdin;
        const wasRaw = stdin.isRaw;
        stdin.setRawMode(true);
        stdin.resume();
        let value = "";
        const cleanup = () => {
          stdin.off("data", onData);
          stdin.setRawMode(Boolean(wasRaw));
          stdin.pause();
          process.stdout.write("\n");
        };
        const onData = (chunk: Buffer) => {
          const text = chunk.toString("utf8");
          for (const ch of text) {
            if (ch === "\r" || ch === "\n") {
              cleanup();
              resolve(value);
              return;
            }
            if (ch === "\u0003") {
              cleanup();
              reject(new UsageError("Cancelled."));
              return;
            }
            if (ch === "\u007f" || ch === "\b") {
              value = value.slice(0, -1);
            } else {
              value += ch;
            }
          }
        };
        stdin.on("data", onData);
      });
    },
    async confirm(question: string): Promise<boolean> {
      const answer = (await this.ask(`${question} [y/N] `)).trim().toLowerCase();
      return answer === "y" || answer === "yes";
    },
    async readStdin(): Promise<string> {
      const chunks: Buffer[] = [];
      for await (const chunk of process.stdin) {
        chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer));
      }
      return Buffer.concat(chunks).toString("utf8");
    },
  };
}

export interface CliContext {
  readonly version: string;
  readonly globals: GlobalFlags;
  readonly out: Output;
  readonly style: Style;
  readonly sessions: CliSessionManager;
  readonly prompt: PromptAdapter;
  /** Get an authenticated client for the active (or `-w`/`--pipe`) workspace. */
  client(): Promise<DaemonClient>;
  /** Get both the resolved workspace metadata and an authenticated client. */
  target(): Promise<{ workspace: SavedWorkspace | null; client: DaemonClient }>;
  /** Get an unauthenticated client for local/public endpoints. */
  publicClient(): Promise<DaemonClient>;
  /** Emit JSON if `--json` is set; returns true when emitted. */
  printJson(data: unknown): boolean;
}

export function createCliContext(opts: {
  version: string;
  globals: GlobalFlags;
  out: Output;
  sessions: CliSessionManager;
  prompt?: PromptAdapter;
  isTTY?: boolean;
}): CliContext {
  const useColor =
    !opts.globals.noColor &&
    !opts.globals.json &&
    !process.env.NO_COLOR &&
    (opts.isTTY ?? Boolean(process.stdout.isTTY));
  const style = createStyle(useColor);
  const prompt = opts.prompt ?? createStdPrompt();

  const target = () =>
    opts.sessions.resolveTarget({
      workspace: opts.globals.workspace,
      pipe: opts.globals.pipe,
    });

  return {
    version: opts.version,
    globals: opts.globals,
    out: opts.out,
    style,
    sessions: opts.sessions,
    prompt,
    target,
    async client() {
      return (await target()).client;
    },
    publicClient() {
      return opts.sessions.publicClient({
        workspace: opts.globals.workspace,
        pipe: opts.globals.pipe,
      });
    },
    printJson(data: unknown): boolean {
      if (!opts.globals.json) return false;
      opts.out.log(JSON.stringify(data, null, 2));
      return true;
    },
  };
}

/** Format any thrown command error consistently and return the appropriate exit code. */
export function handleCommandError(error: unknown, out: Output, json = false): number {
  const code =
    (error as { code?: unknown; cause?: { code?: unknown } } | undefined)?.code ??
    (error as { cause?: { code?: unknown } } | undefined)?.cause?.code;

  if (error instanceof UsageError) {
    if (json) out.error(JSON.stringify({ error: error.message, code: "USAGE" }));
    else out.error(error.message);
    return 2;
  }
  if (error instanceof AuthError) {
    if (json) out.error(JSON.stringify({ error: error.message, code: "AUTH" }));
    else out.error(error.message);
    return 4;
  }
  if (code === "ENOENT" || code === "ECONNREFUSED") {
    if (json) {
      out.error(JSON.stringify({ error: "Daemon not running", code }));
    } else {
      out.error("Daemon:   not running (no local daemon is listening)");
    }
    return 3;
  }
  if (code === "PIN_MISMATCH") {
    const msg =
      error instanceof Error
        ? error.message
        : "Remote daemon identity fingerprint does not match the pinned key.";
    if (json) out.error(JSON.stringify({ error: msg, code: "PIN_MISMATCH" }));
    else out.error(msg);
    return 4;
  }

  const message = error instanceof Error ? error.message : String(error);
  if (json) {
    out.error(
      JSON.stringify({
        error: message,
        ...(typeof code === "string" ? { code } : {}),
      }),
    );
  } else {
    out.error(typeof code === "string" ? `Error (${code}): ${message}` : `Error: ${message}`);
  }
  return 1;
}
