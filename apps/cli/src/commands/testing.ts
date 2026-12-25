import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DaemonClient } from "@selfhost/client-sdk";
import { createCliContext, type CliContext, type PromptAdapter } from "../core/context.js";
import type { GlobalFlags } from "../core/args.js";
import { CliSessionManager } from "../session/client.js";
import { CliVault } from "../session/vault.js";
import type { Output } from "./output.js";

/** Test helper: an Output that records every line. */
export function capture(): Output & { lines: string[] } {
  const lines: string[] = [];
  return { lines, log: (l) => lines.push(l), error: (l) => lines.push(`ERR ${l}`) };
}

export type FakeDaemonClient = {
  [K in keyof DaemonClient]?: Record<string, unknown>;
};

/** Test helper: build a CliContext backed by a fake DaemonClient and throwaway vault. */
export function testContext(
  client: FakeDaemonClient,
  opts: {
    globals?: Partial<GlobalFlags>;
    prompt?: Partial<PromptAdapter>;
    sessions?: CliSessionManager;
  } = {},
): { ctx: CliContext; out: Output & { lines: string[] }; cleanup: () => void } {
  const out = capture();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-cli-test-"));
  const vault = new CliVault({ configDir: dir, keychain: null });
  const sessions = opts.sessions ?? new CliSessionManager(vault);
  const globals: GlobalFlags = {
    help: false,
    version: false,
    json: false,
    noColor: true,
    ...opts.globals,
  };
  const prompt: PromptAdapter = {
    isTTY: false,
    ask: async () => "",
    askSecret: async () => "",
    confirm: async () => false,
    readStdin: async () => "",
    ...opts.prompt,
  };

  const base = createCliContext({
    version: "1.0.0-test",
    globals,
    out,
    sessions,
    prompt,
    isTTY: false,
  });

  const typedClient = client as unknown as DaemonClient;
  const ctx: CliContext = {
    ...base,
    client: async () => typedClient,
    publicClient: async () => typedClient,
    target: async () => ({ workspace: null, client: typedClient }),
  };

  return {
    ctx,
    out,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}
