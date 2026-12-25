/** Authentication & workspace management: login, join, whoami, workspace. */
import { parsePermissions, permissionNames } from "@selfhost/contracts";
import { parseOptions, UsageError } from "../core/args.js";
import type { CliContext } from "../core/context.js";
import { formatKeyValue, formatTable } from "../core/format.js";

/**
 * `selfhost login` — claim an unclaimed local daemon, sign in to a local daemon as its owner
 * (ADR-0039), or pair as owner of a remote daemon (`--address`, `--fingerprint`, `--code`).
 */
export async function runLoginCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const { options } = parseOptions(argv, {
    name: { type: "string", short: "n" },
    label: { type: "string", short: "l" },
    device: { type: "string" },
    address: { type: "string", short: "a" },
    fingerprint: { type: "string", short: "f" },
    code: { type: "string", short: "c" },
  });

  if (options.address || options.fingerprint || options.code) {
    if (!options.address || !options.fingerprint || !options.code) {
      throw new UsageError("Remote owner login requires --address, --fingerprint, and --code.");
    }
    let displayName = options.name?.trim();
    if (!displayName && ctx.prompt.isTTY) {
      displayName = (await ctx.prompt.ask("Display name: ")).trim();
    }
    if (!displayName) {
      throw new UsageError('Provide your display name with "--name <name>".');
    }
    const ws = await ctx.sessions.loginRemoteOwner({
      address: options.address,
      fingerprint: options.fingerprint,
      code: options.code,
      displayName,
      label: options.label,
      deviceName: options.device,
    });
    if (ctx.printJson(ws)) return 0;
    ctx.out.log(
      `${ctx.style.green("✓")} Signed in as owner of remote workspace ${ctx.style.bold(ws.label)} (${ws.endpoint}).`,
    );
    return 0;
  }

  const { workspace, claimed } = await ctx.sessions.loginLocal({
    displayName: options.name,
    label: options.label,
    pipe: ctx.globals.pipe,
    deviceName: options.device,
  });
  if (ctx.printJson({ workspace, claimed })) return 0;
  const verb = claimed ? "Claimed ownership of" : "Signed in to";
  ctx.out.log(
    `${ctx.style.green("✓")} ${verb} local workspace ${ctx.style.bold(workspace.label)}.`,
  );
  return 0;
}

/**
 * `selfhost join <invite-link>` (or `--address`, `--fingerprint`, `--code`) — join a remote
 * workspace over pinned HTTPS (ADR-0008, ADR-0010).
 */
export async function runJoinCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const { options, positionals } = parseOptions(argv, {
    name: { type: "string", short: "n" },
    label: { type: "string", short: "l" },
    device: { type: "string" },
    address: { type: "string", short: "a" },
    fingerprint: { type: "string", short: "f" },
    code: { type: "string", short: "c" },
  });

  const link = positionals[0];
  let displayName = options.name?.trim();
  if (!displayName && ctx.prompt.isTTY) {
    displayName = (await ctx.prompt.ask("Your display name: ")).trim();
  }
  if (!displayName) {
    throw new UsageError('Provide your display name with "--name <name>".');
  }

  const ws = await ctx.sessions.joinRemote({
    link,
    address: options.address,
    fingerprint: options.fingerprint,
    code: options.code,
    displayName,
    label: options.label,
    deviceName: options.device,
  });
  if (ctx.printJson(ws)) return 0;
  ctx.out.log(
    `${ctx.style.green("✓")} Joined workspace ${ctx.style.bold(ws.label)} (${ws.endpoint}).`,
  );
  return 0;
}

/** `selfhost whoami` — show current user, workspace, role status, and permissions. */
export async function runWhoamiCommand(ctx: CliContext): Promise<number> {
  const { workspace, client } = await ctx.target();
  const me = await client.auth.whoami();
  const perms = permissionNames(parsePermissions(me.permissions));
  if (ctx.printJson({ ...me, permissionNames: perms, workspace })) return 0;

  const lines = formatKeyValue(
    [
      ["User", `${me.displayName}${me.isOwner ? " (Owner)" : ""}`],
      ["Workspace", `${me.workspaceName}${workspace ? ` [${workspace.kind}]` : ""}`],
      ["Workspace ID", me.workspaceId],
      ["User ID", me.userId],
      ["Device ID", me.deviceId],
      ["Permissions", me.isOwner ? "All (owner)" : perms.length > 0 ? perms.join(", ") : "None"],
    ],
    ctx.style,
  );
  for (const line of lines) ctx.out.log(line);
  return 0;
}

/** `selfhost workspace <list|use|current|rename|remove|join>` */
export async function runWorkspaceCommand(
  ctx: CliContext,
  argv: readonly string[],
): Promise<number> {
  const [sub = "list", ...rest] = argv;
  await ctx.sessions.init();

  switch (sub) {
    case "list":
    case "ls": {
      const list = ctx.sessions.vault.list();
      const activeId = ctx.sessions.vault.active()?.id ?? null;
      if (ctx.printJson({ activeId, workspaces: list })) return 0;
      if (list.length === 0) {
        ctx.out.log(
          'No saved workspaces. Run "selfhost login" for this computer or "selfhost join <link>" for a remote one.',
        );
        return 0;
      }
      const rows = list.map((ws) => [
        ws.id === activeId ? ctx.style.green("*") : " ",
        ws.label,
        ws.kind,
        ws.endpoint,
        ws.id,
      ]);
      for (const line of formatTable(["", "LABEL", "KIND", "ENDPOINT", "ID"], rows, ctx.style)) {
        ctx.out.log(line);
      }
      return 0;
    }

    case "current": {
      const active = ctx.sessions.vault.active();
      if (ctx.printJson(active ?? null)) return 0;
      if (!active) {
        ctx.out.log("No active workspace saved yet (defaults to local daemon).");
        return 0;
      }
      for (const line of formatKeyValue(
        [
          ["Label", active.label],
          ["Kind", active.kind],
          ["Endpoint", active.endpoint],
          ["ID", active.id],
          ["Workspace ID", active.workspaceId],
          ...(active.fingerprint
            ? ([["Fingerprint", active.fingerprint]] as [string, string][])
            : []),
        ],
        ctx.style,
      )) {
        ctx.out.log(line);
      }
      return 0;
    }

    case "use":
    case "switch": {
      const [query] = rest;
      if (!query) throw new UsageError("Usage: selfhost workspace use <name|id>");
      const ws = ctx.sessions.vault.find(query);
      if (!ws) throw new UsageError(`Workspace "${query}" was not found.`);
      ctx.sessions.vault.setActive(ws.id);
      if (ctx.printJson(ws)) return 0;
      ctx.out.log(`Active workspace set to ${ctx.style.bold(ws.label)} (${ws.kind}).`);
      return 0;
    }

    case "rename": {
      const [query, ...nameParts] = rest;
      const newLabel = nameParts.join(" ").trim();
      if (!query || !newLabel) {
        throw new UsageError("Usage: selfhost workspace rename <name|id> <new-label>");
      }
      const ws = ctx.sessions.vault.find(query);
      if (!ws) throw new UsageError(`Workspace "${query}" was not found.`);
      const updated = ctx.sessions.vault.update(ws.id, { label: newLabel, customLabel: true })!;
      if (ctx.printJson(updated)) return 0;
      ctx.out.log(`Renamed workspace to ${ctx.style.bold(updated.label)}.`);
      return 0;
    }

    case "remove":
    case "rm":
    case "delete": {
      const [query] = rest;
      if (!query) throw new UsageError("Usage: selfhost workspace remove <name|id>");
      const ws = ctx.sessions.vault.find(query);
      if (!ws) throw new UsageError(`Workspace "${query}" was not found.`);
      ctx.sessions.vault.remove(ws.id);
      if (ctx.printJson({ removed: ws.id })) return 0;
      ctx.out.log(`Removed workspace ${ctx.style.bold(ws.label)}.`);
      return 0;
    }

    case "join":
      return runJoinCommand(ctx, rest);

    default:
      throw new UsageError(
        `Unknown workspace subcommand "${sub}". Use: list, current, use, rename, remove, join.`,
      );
  }
}
