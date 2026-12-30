/** Team & workspace governance: members, roles, invites, devices, audit log, remote access. */
import {
  DANGEROUS_PERMISSIONS,
  Permission,
  SUBDOMAIN_SPECS,
  activeAppHostPattern,
  parsePermissions,
  permissionNames,
  permissionsOf,
  serializePermissions,
  type PermissionName,
  type SubdomainOverrides,
  type SubdomainPrefixesPatch,
} from "@selfhost/contracts";
import { parseIntOption, parseOptions, UsageError } from "../core/args.js";
import type { CliContext } from "../core/context.js";
import {
  colorStatus,
  formatKeyValue,
  formatRelativeTime,
  formatTable,
  formatTimestamp,
} from "../core/format.js";
import { resolveMember, resolveRole } from "../core/resolve.js";

const ALL_PERMISSION_NAMES = new Set<string>(Object.keys(Permission));
const DANGEROUS_SET = new Set<string>(DANGEROUS_PERMISSIONS);

function parsePermissionList(raw: string): string {
  const trimmed = raw.trim();
  if (/^(0|[1-9][0-9]*)$/.test(trimmed)) return trimmed;
  if (trimmed === "" || trimmed.toLowerCase() === "none") return "0";
  const names = trimmed
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  for (const name of names) {
    if (!ALL_PERMISSION_NAMES.has(name)) {
      throw new UsageError(
        `Unknown permission "${name}". Run "selfhost roles permissions" to list valid names.`,
      );
    }
  }
  return serializePermissions(permissionsOf(...(names as PermissionName[])));
}

/** `selfhost members <list|set-roles|remove>` */
export async function runMembersCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const [sub = "list", ...rest] = argv;
  const client = await ctx.client();

  switch (sub) {
    case "list":
    case "ls": {
      const [members, roles] = await Promise.all([client.members.list(), client.roles.list()]);
      if (ctx.printJson(members)) return 0;
      const roleMap = new Map(roles.map((r) => [r.id, r.name]));
      const rows = members.map((m) => [
        m.displayName,
        m.isOwner
          ? ctx.style.cyan("Owner")
          : m.roleIds.map((id) => roleMap.get(id) ?? id).join(", ") || "—",
        formatTimestamp(m.createdAt),
        m.id,
      ]);
      for (const line of formatTable(["NAME", "ROLES", "JOINED", "ID"], rows, ctx.style)) {
        ctx.out.log(line);
      }
      return 0;
    }

    case "set-roles": {
      const [memberQuery, ...roleQueries] = rest;
      if (!memberQuery) {
        throw new UsageError("Usage: selfhost members set-roles <member> [role1 role2 ...]");
      }
      const member = await resolveMember(client, memberQuery);
      const roleIds: string[] = [];
      for (const q of roleQueries) {
        if (q === "none") continue;
        roleIds.push((await resolveRole(client, q)).id);
      }
      const updated = await client.members.setRoles({ userId: member.id, roleIds });
      if (ctx.printJson(updated)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Updated roles for ${ctx.style.bold(updated.displayName)}.`,
      );
      return 0;
    }

    case "remove":
    case "rm": {
      const [memberQuery] = rest;
      if (!memberQuery) throw new UsageError("Usage: selfhost members remove <member>");
      const member = await resolveMember(client, memberQuery);
      const res = await client.members.remove({ userId: member.id });
      if (ctx.printJson(res)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Removed member ${ctx.style.bold(member.displayName)}.`);
      return 0;
    }

    default:
      throw new UsageError(`Unknown members subcommand "${sub}". Use: list, set-roles, remove.`);
  }
}

/** `selfhost roles <list|create|update|delete|permissions>` */
export async function runRolesCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const [sub = "list", ...rest] = argv;

  if (sub === "permissions" || sub === "perms") {
    const names = Object.keys(Permission) as PermissionName[];
    if (
      ctx.printJson(
        names.map((name) => ({
          name,
          bit: Permission[name].toString(),
          dangerous: DANGEROUS_SET.has(name),
        })),
      )
    ) {
      return 0;
    }
    const rows = names.map((name) => [
      name,
      DANGEROUS_SET.has(name) ? ctx.style.yellow("dangerous") : "",
    ]);
    for (const line of formatTable(["PERMISSION", "NOTE"], rows, ctx.style)) ctx.out.log(line);
    return 0;
  }

  const client = await ctx.client();

  switch (sub) {
    case "list":
    case "ls": {
      const roles = await client.roles.list();
      if (ctx.printJson(roles)) return 0;
      const rows = roles.map((r) => {
        const names = permissionNames(parsePermissions(r.permissions));
        return [
          r.name,
          String(r.position),
          r.color ?? "—",
          names.length > 0 ? names.join(", ") : "none",
          r.id,
        ];
      });
      for (const line of formatTable(
        ["NAME", { header: "POS", align: "right" }, "COLOR", "PERMISSIONS", "ID"],
        rows,
        ctx.style,
      )) {
        ctx.out.log(line);
      }
      return 0;
    }

    case "create": {
      const { options, positionals } = parseOptions(rest, {
        permissions: { type: "string", short: "p" },
        position: { type: "string" },
        color: { type: "string" },
      });
      const name = positionals.join(" ").trim();
      if (!name) {
        throw new UsageError(
          "Usage: selfhost roles create <name> --permissions PERM1,PERM2 [--position <n>] [--color <#rrggbb>]",
        );
      }
      const permissions = parsePermissionList(options.permissions ?? "VIEW_WORKSPACE");
      const position =
        parseIntOption(options.position, "--position", { min: 0, max: 1_000_000 }) ?? 10;
      const created = await client.roles.create({
        name,
        color: options.color ?? null,
        position,
        permissions,
      });
      if (ctx.printJson(created)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Created role ${ctx.style.bold(created.name)} (${created.id}).`,
      );
      return 0;
    }

    case "update": {
      const { options, positionals } = parseOptions(rest, {
        name: { type: "string", short: "n" },
        permissions: { type: "string", short: "p" },
        position: { type: "string" },
        color: { type: "string" },
      });
      const query = positionals[0];
      if (!query) {
        throw new UsageError(
          "Usage: selfhost roles update <role> [--name ...] [--permissions ...] [--position <n>] [--color <#rrggbb|none>]",
        );
      }
      const role = await resolveRole(client, query);
      const position = parseIntOption(options.position, "--position", { min: 0, max: 1_000_000 });
      const updated = await client.roles.update({
        id: role.id,
        ...(options.name !== undefined ? { name: options.name } : {}),
        ...(options.permissions !== undefined
          ? { permissions: parsePermissionList(options.permissions) }
          : {}),
        ...(position !== undefined ? { position } : {}),
        ...(options.color !== undefined
          ? { color: options.color === "none" ? null : options.color }
          : {}),
      });
      if (ctx.printJson(updated)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Updated role ${ctx.style.bold(updated.name)}.`);
      return 0;
    }

    case "delete":
    case "rm": {
      const [query] = rest;
      if (!query) throw new UsageError("Usage: selfhost roles delete <role>");
      const role = await resolveRole(client, query);
      const res = await client.roles.delete({ id: role.id });
      if (ctx.printJson(res)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Deleted role ${ctx.style.bold(role.name)}.`);
      return 0;
    }

    default:
      throw new UsageError(
        `Unknown roles subcommand "${sub}". Use: list, create, update, delete, permissions.`,
      );
  }
}

/** `selfhost invites <list|create|revoke>` */
export async function runInvitesCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const [sub = "list", ...rest] = argv;
  const client = await ctx.client();

  switch (sub) {
    case "list":
    case "ls": {
      const [invites, roles] = await Promise.all([client.invites.list(), client.roles.list()]);
      if (ctx.printJson(invites)) return 0;
      if (invites.length === 0) {
        ctx.out.log("No pending invites.");
        return 0;
      }
      const roleMap = new Map(roles.map((r) => [r.id, r.name]));
      const rows = invites.map((inv) => [
        inv.id,
        inv.roleIds.map((id) => roleMap.get(id) ?? id).join(", ") || "none",
        formatTimestamp(inv.createdAt),
        formatRelativeTime(inv.expiresAt),
      ]);
      for (const line of formatTable(["ID", "ROLES", "CREATED", "EXPIRES"], rows, ctx.style)) {
        ctx.out.log(line);
      }
      return 0;
    }

    case "create": {
      const { options } = parseOptions(rest, {
        role: { type: "string", short: "r", multiple: true },
        expires: { type: "string" },
        address: { type: "string", short: "a" },
      });
      const roleIds: string[] = [];
      for (const q of options.role) {
        for (const piece of q
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)) {
          roleIds.push((await resolveRole(client, piece)).id);
        }
      }
      const expiresInHours =
        parseIntOption(options.expires, "--expires", { min: 1, max: 720 }) ?? 72;
      const inv = await client.invites.create({
        roleIds,
        expiresInHours,
        ...(options.address ? { address: options.address } : {}),
      });
      if (ctx.printJson(inv)) return 0;
      const pairs: [string, string][] = [
        ["Invite code", ctx.style.bold(inv.code)],
        ["Expires", formatTimestamp(inv.expiresAt)],
      ];
      if (inv.transport === "tunnel") {
        pairs.push(["Reachability", ctx.style.green("Internet (Cloudflare tunnel)")]);
      } else if (inv.transport === "direct") {
        pairs.push([
          "Reachability",
          ctx.style.yellow("Direct / LAN only (start a tunnel for other networks)"),
        ]);
      }
      if (inv.webLink) pairs.push(["Web link", inv.webLink]);
      if (inv.link) pairs.push(["Join link", inv.link]);
      else {
        pairs.push([
          "Note",
          'Run "selfhost remote tunnel start --quick" (or "selfhost remote enable") to generate a shareable link.',
        ]);
      }
      for (const line of formatKeyValue(pairs, ctx.style)) ctx.out.log(line);
      return 0;
    }

    case "revoke":
    case "rm":
    case "delete": {
      const [id] = rest;
      if (!id) throw new UsageError("Usage: selfhost invites revoke <invite-id>");
      const res = await client.invites.revoke({ id });
      if (ctx.printJson(res)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Revoked invite ${res.id}.`);
      return 0;
    }

    default:
      throw new UsageError(`Unknown invites subcommand "${sub}". Use: list, create, revoke.`);
  }
}

/** `selfhost devices <list|revoke>` */
export async function runDevicesCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const [sub = "list", ...rest] = argv;
  const client = await ctx.client();

  switch (sub) {
    case "list":
    case "ls": {
      const { options } = parseOptions(rest, {
        all: { type: "boolean", short: "a" },
      });
      const devices = await client.devices.list({ all: options.all ?? false });
      if (ctx.printJson(devices)) return 0;
      const rows = devices.map((d) => [
        d.current ? ctx.style.green("*") : " ",
        d.name,
        d.platform,
        d.lastSeenAt ? formatRelativeTime(d.lastSeenAt) : "never",
        formatTimestamp(d.createdAt),
        d.id,
      ]);
      for (const line of formatTable(
        ["", "NAME", "PLATFORM", "LAST SEEN", "PAIRED", "ID"],
        rows,
        ctx.style,
      )) {
        ctx.out.log(line);
      }
      return 0;
    }

    case "revoke":
    case "rm": {
      const [id] = rest;
      if (!id) throw new UsageError("Usage: selfhost devices revoke <device-id>");
      const res = await client.devices.revoke({ id });
      if (ctx.printJson(res)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Revoked device ${res.id}.`);
      return 0;
    }

    default:
      throw new UsageError(`Unknown devices subcommand "${sub}". Use: list, revoke.`);
  }
}

/** `selfhost audit [--limit <n>] [--before <id>]` */
export async function runAuditCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const { options } = parseOptions(argv, {
    limit: { type: "string", short: "n" },
    before: { type: "string" },
  });
  const limit = parseIntOption(options.limit, "--limit", { min: 1, max: 200 }) ?? 50;
  const client = await ctx.client();
  const events = await client.audit.list({
    limit,
    ...(options.before ? { before: options.before } : {}),
  });
  if (ctx.printJson(events)) return 0;
  if (events.length === 0) {
    ctx.out.log("No audit log entries.");
    return 0;
  }
  const rows = events.map((e) => [
    formatTimestamp(e.at),
    e.action,
    e.target ?? "—",
    e.actorUserId ?? "system",
    e.id,
  ]);
  for (const line of formatTable(["TIME", "ACTION", "TARGET", "ACTOR", "ID"], rows, ctx.style)) {
    ctx.out.log(line);
  }
  return 0;
}

function readPrefixPatch(options: {
  api?: string;
  join?: string;
  hooks?: string;
  status?: string;
  apps?: string;
}): SubdomainPrefixesPatch | undefined {
  const patch: SubdomainPrefixesPatch = {};
  if (options.api !== undefined) patch.api = options.api;
  if (options.join !== undefined) patch.join = options.join;
  if (options.hooks !== undefined) patch.hooks = options.hooks;
  if (options.status !== undefined) patch.status = options.status;
  if (options.apps !== undefined) {
    patch.apps = options.apps.toLowerCase() === "none" ? "" : options.apps;
  }
  return Object.keys(patch).length > 0 ? patch : undefined;
}

function readOverridesPatch(options: {
  "api-host"?: string;
  "join-host"?: string;
  "hooks-host"?: string;
  "status-host"?: string;
  "apps-host"?: string;
}): SubdomainOverrides | undefined {
  const patch: SubdomainOverrides = {};
  const set = (key: keyof SubdomainOverrides, raw: string | undefined) => {
    if (raw === undefined) return;
    patch[key] = raw.toLowerCase() === "none" || raw.trim() === "" ? null : raw;
  };
  set("api", options["api-host"]);
  set("join", options["join-host"]);
  set("hooks", options["hooks-host"]);
  set("status", options["status-host"]);
  set("apps", options["apps-host"]);
  return Object.keys(patch).length > 0 ? patch : undefined;
}

/** `selfhost remote <status|enable|disable|tunnel|subdomains>` */
export async function runRemoteCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const [sub = "status", ...rest] = argv;
  const client = await ctx.client();

  switch (sub) {
    case "status":
    case "get": {
      const state = await client.remoteAccess.get();
      if (ctx.printJson(state)) return 0;
      const pairs: [string, string][] = [
        ["Direct access", state.enabled ? ctx.style.green("yes") : ctx.style.dim("no")],
        ["Listening", colorStatus(state.listening ? "online" : "off", ctx.style)],
        ["Address", `${state.host}:${state.port}`],
        ["Fingerprint", state.fingerprint],
        [
          "Tunnel",
          state.tunnel
            ? `${colorStatus(state.tunnel.state, ctx.style)} (${state.tunnel.mode})`
            : ctx.style.dim("off"),
        ],
      ];
      if (state.tunnel?.apiUrl) pairs.push(["API URL", state.tunnel.apiUrl]);
      if (state.tunnel?.joinUrl) pairs.push(["Join URL", state.tunnel.joinUrl]);
      if (state.tunnel?.hooksUrl) pairs.push(["Webhooks URL", state.tunnel.hooksUrl]);
      if (state.tunnel?.statusUrl) pairs.push(["Status URL", state.tunnel.statusUrl]);
      if (state.tunnel?.originUrl) pairs.push(["Tunnel origin", state.tunnel.originUrl]);
      if (state.tunnel?.error) pairs.push(["Tunnel error", ctx.style.red(state.tunnel.error)]);
      if (state.managedByEnvironment) pairs.push(["Managed by", "SELFHOST_REMOTE_LISTEN"]);
      if (state.error) pairs.push(["Error", ctx.style.red(state.error)]);
      for (const line of formatKeyValue(pairs, ctx.style)) ctx.out.log(line);
      if (state.tunnel?.subdomains) {
        const subMap = state.tunnel.subdomains;
        ctx.out.log("");
        const rows = SUBDOMAIN_SPECS.map((spec) => [
          spec.role,
          spec.role === "apps" ? subMap.appsPattern : subMap[spec.role],
          spec.title,
        ]);
        for (const line of formatTable(["ROLE", "SUBDOMAIN", "PURPOSE"], rows, ctx.style)) {
          ctx.out.log(line);
        }
        ctx.out.log(`  App pattern: ${activeAppHostPattern(subMap)}`);
      }
      return 0;
    }

    case "enable": {
      const { options } = parseOptions(rest, {
        host: { type: "string" },
        port: { type: "string", short: "p" },
      });
      const port = parseIntOption(options.port, "--port", { min: 1, max: 65535 });
      const state = await client.remoteAccess.update({
        enabled: true,
        ...(options.host ? { host: options.host } : {}),
        ...(port !== undefined ? { port } : {}),
      });
      if (ctx.printJson(state)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Remote access enabled on ${state.host}:${state.port}.`);
      ctx.out.log(`  Fingerprint: ${state.fingerprint}`);
      return 0;
    }

    case "disable": {
      const state = await client.remoteAccess.update({ enabled: false });
      if (ctx.printJson(state)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Remote access disabled.`);
      return 0;
    }

    case "tunnel": {
      const [action = "status", ...tunnelArgs] = rest;
      switch (action) {
        case "status":
          return runRemoteCommand(ctx, ["status"]);

        case "start": {
          const { options } = parseOptions(tunnelArgs, {
            quick: { type: "boolean", short: "q" },
            token: { type: "string", short: "t" },
            domain: { type: "string", short: "d" },
            api: { type: "string" },
            join: { type: "string" },
            hooks: { type: "string" },
            status: { type: "string" },
            apps: { type: "string" },
            "api-host": { type: "string" },
            "join-host": { type: "string" },
            "hooks-host": { type: "string" },
            "status-host": { type: "string" },
            "apps-host": { type: "string" },
            "app-pattern": { type: "string" },
            autostart: { type: "boolean" },
            "no-autostart": { type: "boolean" },
          });
          if (options.quick && options.token) {
            throw new UsageError("Choose either --quick or --token, not both.");
          }
          const mode: "quick" | "token" = options.quick
            ? "quick"
            : options.token || options.domain
              ? "token"
              : "quick";
          const prefixes = readPrefixPatch(options);
          const overrides = readOverridesPatch(options);
          const appHostPattern =
            options["app-pattern"] !== undefined
              ? options["app-pattern"].toLowerCase() === "none"
                ? null
                : options["app-pattern"]
              : undefined;
          const autoStart = options["no-autostart"] ? false : (options.autostart ?? true);
          const state = await client.remoteAccess.startTunnel({
            mode,
            autoStart,
            ...(options.token ? { token: options.token } : {}),
            ...(options.domain ? { baseDomain: options.domain } : {}),
            ...(prefixes ? { prefixes } : {}),
            ...(overrides ? { overrides } : {}),
            ...(appHostPattern !== undefined ? { appHostPattern } : {}),
          });
          if (ctx.printJson(state)) return 0;
          ctx.out.log(
            `${ctx.style.green("✓")} Engine Cloudflare tunnel starting (${state.tunnel.mode}).`,
          );
          if (state.tunnel.originUrl) {
            ctx.out.log(`  Local origin: ${state.tunnel.originUrl} (No TLS Verify)`);
          }
          if (state.tunnel.subdomains) {
            ctx.out.log(`  API:      https://${state.tunnel.subdomains.api}`);
            ctx.out.log(`  Invites:  https://${state.tunnel.subdomains.join}`);
            ctx.out.log(`  Webhooks: https://${state.tunnel.subdomains.hooks}`);
            ctx.out.log(`  Status:   https://${state.tunnel.subdomains.status}`);
            ctx.out.log(`  Apps:     ${state.tunnel.subdomains.appsPattern}`);
            if (state.tunnel.subdomains.appHostPattern) {
              ctx.out.log(`  Pattern:  ${state.tunnel.subdomains.appHostPattern}`);
            }
          }
          return 0;
        }

        case "stop": {
          const state = await client.remoteAccess.stopTunnel();
          if (ctx.printJson(state)) return 0;
          ctx.out.log(`${ctx.style.green("✓")} Engine Cloudflare tunnel stopped.`);
          return 0;
        }

        case "remove":
        case "rm": {
          const state = await client.remoteAccess.removeTunnel();
          if (ctx.printJson(state)) return 0;
          ctx.out.log(`${ctx.style.green("✓")} Engine Cloudflare tunnel removed.`);
          return 0;
        }

        default:
          throw new UsageError(
            `Unknown remote tunnel subcommand "${action}". Use: status, start, stop, remove.`,
          );
      }
    }

    case "subdomains": {
      const { options } = parseOptions(rest, {
        domain: { type: "string", short: "d" },
        api: { type: "string" },
        join: { type: "string" },
        hooks: { type: "string" },
        status: { type: "string" },
        apps: { type: "string" },
        "api-host": { type: "string" },
        "join-host": { type: "string" },
        "hooks-host": { type: "string" },
        "status-host": { type: "string" },
        "apps-host": { type: "string" },
        "app-pattern": { type: "string" },
      });
      const prefixes = readPrefixPatch(options);
      const overrides = readOverridesPatch(options);
      const appHostPattern =
        options["app-pattern"] !== undefined
          ? options["app-pattern"].toLowerCase() === "none"
            ? null
            : options["app-pattern"]
          : undefined;
      const hasMutation =
        options.domain !== undefined ||
        prefixes !== undefined ||
        overrides !== undefined ||
        appHostPattern !== undefined;
      if (!hasMutation) {
        const current = await client.remoteAccess.get();
        if (ctx.printJson(current.tunnel?.subdomains ?? null)) return 0;
        if (!current.tunnel?.subdomains) {
          ctx.out.log(
            'No subdomains configured. Set one with "selfhost remote subdomains --domain <domain|*.domain>".',
          );
          return 0;
        }
        const subMap = current.tunnel.subdomains;
        const rows = SUBDOMAIN_SPECS.map((spec) => [
          spec.role,
          spec.role === "apps" ? subMap.appsPattern : subMap[spec.role],
          spec.title,
        ]);
        for (const line of formatTable(["ROLE", "SUBDOMAIN", "PURPOSE"], rows, ctx.style)) {
          ctx.out.log(line);
        }
        ctx.out.log(`  App pattern: ${activeAppHostPattern(subMap)}`);
        return 0;
      }
      let baseDomain: string | null;
      if (options.domain !== undefined) {
        baseDomain = options.domain.toLowerCase() === "none" ? null : options.domain;
      } else {
        const current = await client.remoteAccess.get();
        baseDomain = current.tunnel?.subdomains?.baseDomain ?? null;
        if (!baseDomain) {
          throw new UsageError(
            'No base domain is set yet. Pass "--domain <domain|*.domain>" along with your options.',
          );
        }
      }
      const state = await client.remoteAccess.updateSubdomains({
        baseDomain,
        ...(prefixes ? { prefixes } : {}),
        ...(overrides ? { overrides } : {}),
        ...(appHostPattern !== undefined ? { appHostPattern } : {}),
      });
      if (ctx.printJson(state)) return 0;
      if (!state.tunnel.subdomains) {
        ctx.out.log(`${ctx.style.green("✓")} Cleared engine subdomains.`);
        return 0;
      }
      ctx.out.log(
        `${ctx.style.green("✓")} Updated subdomains for ${ctx.style.bold(state.tunnel.subdomains.baseDomain)}.`,
      );
      const subMap = state.tunnel.subdomains;
      const rows = SUBDOMAIN_SPECS.map((spec) => [
        spec.role,
        spec.role === "apps" ? subMap.appsPattern : subMap[spec.role],
        spec.title,
      ]);
      for (const line of formatTable(["ROLE", "SUBDOMAIN", "PURPOSE"], rows, ctx.style)) {
        ctx.out.log(line);
      }
      ctx.out.log(`  App pattern: ${activeAppHostPattern(subMap)}`);
      return 0;
    }

    default:
      throw new UsageError(
        `Unknown remote subcommand "${sub}". Use: status, enable, disable, tunnel, subdomains.`,
      );
  }
}
