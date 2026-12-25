import type { DaemonClient } from "@selfhost/client-sdk";
import type { CapabilityInfo, FeatureStatus, FixAction, Toolchain } from "@selfhost/contracts";
import { parseOptions } from "../core/args.js";
import type { CliContext } from "../core/context.js";
import { reportUnreachable, type Output } from "./output.js";

const MARK: Record<CapabilityInfo["state"] | FeatureStatus["state"], string> = {
  available: "✓",
  ready: "✓",
  degraded: "~",
  missing: "✗",
  unavailable: "✗",
  error: "!",
};

export function describeFix(fix: FixAction): string {
  switch (fix.kind) {
    case "open-docs":
      return `install: ${fix.url}`;
    case "install-managed":
      return "downloaded automatically when needed";
    case "sign-in":
      return `sign in to ${fix.provider}`;
    case "start-service":
      return `start ${fix.service}`;
    case "configure":
      return `set up ${fix.setting}`;
  }
}

/** The toolchain as plain text (ADR-0015): tools, then features with what they're missing. */
export function formatToolchain(toolchain: Toolchain): string[] {
  const lines = ["Tools on the daemon's computer", ""];
  const idWidth = Math.max(...toolchain.capabilities.map((c) => c.id.length), 4);
  const versionWidth = Math.max(...toolchain.capabilities.map((c) => (c.version ?? "").length), 7);
  for (const c of toolchain.capabilities) {
    const facts =
      c.state === "available"
        ? [c.source === "managed" ? "managed copy" : c.path, c.detail].filter(Boolean).join("  ")
        : [c.detail, ...c.fixes.map(describeFix)].filter(Boolean).join(" — ");
    lines.push(
      `  ${MARK[c.state]} ${c.id.padEnd(idWidth)}  ${(c.version ?? "").padEnd(versionWidth)}  ${facts}`.trimEnd(),
    );
  }
  lines.push("", "Features", "");
  const labelWidth = Math.max(...toolchain.features.map((f) => f.label.length));
  for (const f of toolchain.features) {
    const note =
      f.state === "ready"
        ? "ready"
        : `${f.state === "degraded" ? "works, without" : "needs"} ${f.missing.join(", ")}`;
    lines.push(`  ${MARK[f.state]} ${f.label.padEnd(labelWidth)}  ${note}`);
  }
  return lines;
}

/** `selfhost tools [--refresh]` — returns the process exit code. */
export async function toolsCommand(
  client: DaemonClient,
  out: Output,
  opts: { refresh?: boolean; json?: boolean } = {},
): Promise<number> {
  try {
    const toolchain = await (opts.refresh ? client.toolchain.refresh() : client.toolchain.get());
    if (opts.json) {
      out.log(JSON.stringify(toolchain, null, 2));
      return 0;
    }
    for (const line of formatToolchain(toolchain)) out.log(line);
    return 0;
  } catch (error) {
    return reportUnreachable(error, out);
  }
}

export async function runToolsCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const { options } = parseOptions(argv, {
    refresh: { type: "boolean", short: "r" },
  });
  // Local daemon allows toolchain without auth; remote workspaces need auth.
  await ctx.sessions.init();
  const active = ctx.globals.workspace
    ? ctx.sessions.vault.find(ctx.globals.workspace)
    : ctx.sessions.vault.active();
  const client =
    !ctx.globals.pipe && active?.kind === "remote" ? await ctx.client() : await ctx.publicClient();
  return toolsCommand(client, ctx.out, {
    refresh: options.refresh ?? false,
    json: ctx.globals.json,
  });
}
