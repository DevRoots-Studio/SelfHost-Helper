import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ServiceRow } from "@selfhost/db";
import type { RuntimeProvider } from "@selfhost/plugin-sdk";
import { afterAll, describe, expect, it } from "vitest";
import type { Caller } from "../../../gateway/access.js";
import type { SecretBox } from "../../../core/secrets/secret-box.js";
import type { AppContext } from "../app-context.js";
import { TerminalService } from "./terminal.service.js";

const NOTE = "Couldn't get Node 20, so using the Node already on this computer";

describe("TerminalService runtime notes", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "terminal-notes-"));
  const service = { id: "svc", workspaceId: "ws", plan: null, port: null } as unknown as ServiceRow;
  const ctx = {
    store: { t: {}, run: async () => [] },
    service: async () => service,
    audit: async () => {},
    workdir: () => dir,
  } as unknown as AppContext;
  const runtimes = {
    ensure: async (_spec: unknown, opts: { log(line: string): void }) => {
      opts.log(NOTE);
      return { pathDirs: [] };
    },
  } as unknown as RuntimeProvider;
  const terminal = new TerminalService({
    ctx,
    runtimes,
    secrets: {} as SecretBox,
    baseEnv: () => ({ PATH: process.env.PATH ?? "" }),
  });
  const caller = { userId: "u" } as Caller;

  const runToEnd = async (command: string) => {
    const session = await terminal.run(caller, "svc", command);
    for (let i = 0; i < 100; i++) {
      const feed = await terminal.feed(caller, "svc");
      if (feed.sessions.find((s) => s.id === session.id)?.state !== "running") return;
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  const notes = async () =>
    (await terminal.feed(caller, "svc")).lines.filter((l) => l.text === NOTE).length;

  afterAll(() => {
    terminal.shutdown();
    rmSync(dir, { recursive: true, force: true });
  });

  it("says a runtime note once per console, not before every command", async () => {
    await runToEnd("exit 0");
    await runToEnd("exit 0");
    expect(await notes()).toBe(1);
  });

  it("says it again after the console is cleared", async () => {
    await terminal.clear(caller, "svc");
    expect(await notes()).toBe(0);
    await runToEnd("exit 0");
    expect(await notes()).toBe(1);
  });
});
