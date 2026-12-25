/** Public exposure: Cloudflare tunnels (`tunnel`) and custom domains with HTTPS (`domains`). */
import { parseIntOption, parseOptions, UsageError } from "../core/args.js";
import type { CliContext } from "../core/context.js";
import { colorStatus, formatKeyValue, formatTable } from "../core/format.js";
import { resolveApp, resolveDomain } from "../core/resolve.js";

/** `selfhost tunnel <status|start|stop|remove> <app> ...` */
export async function runTunnelCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (!sub) {
    throw new UsageError("Usage: selfhost tunnel <status|start|stop|remove> <app> [options]");
  }

  switch (sub) {
    case "status":
    case "get": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery) throw new UsageError("Usage: selfhost tunnel status <app>");
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const t = await client.tunnels.get({ id: service.id });
      if (ctx.printJson(t)) return 0;
      const pairs: [string, string][] = [
        ["Configured", t.configured ? "yes" : "no"],
        ["State", colorStatus(t.state, ctx.style)],
        ["Kind", t.kind ?? "—"],
        ["Public URL", t.publicUrl ?? "—"],
        ["Hostname", t.hostname ?? "—"],
        ["Auto-start", t.autoStart ? "yes" : "no"],
      ];
      if (t.error) pairs.push(["Error", ctx.style.red(t.error)]);
      for (const line of formatKeyValue(pairs, ctx.style)) ctx.out.log(line);
      return 0;
    }

    case "start": {
      const { options, positionals } = parseOptions(rest, {
        quick: { type: "boolean" },
        token: { type: "string" },
        hostname: { type: "string" },
        autostart: { type: "boolean" },
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery) {
        throw new UsageError(
          "Usage: selfhost tunnel start <app> [--quick | --token <token> [--hostname <host>]] [--autostart]",
        );
      }
      const kind: "quick" | "token" = options.token || options.hostname ? "token" : "quick";
      if (options.quick && (options.token || options.hostname)) {
        throw new UsageError("Cannot combine --quick with --token or --hostname.");
      }
      const client = await ctx.client();
      const { project, service } = await resolveApp(client, appQuery, options.service);
      const t = await client.tunnels.start({
        id: service.id,
        kind,
        ...(options.token ? { token: options.token } : {}),
        ...(options.hostname ? { hostname: options.hostname } : {}),
        autoStart: options.autostart ?? false,
      });
      if (ctx.printJson(t)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Tunnel for ${ctx.style.bold(project.name)} is ${colorStatus(t.state, ctx.style)}${t.publicUrl ? ` (${t.publicUrl})` : ""}.`,
      );
      return 0;
    }

    case "stop": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery) throw new UsageError("Usage: selfhost tunnel stop <app>");
      const client = await ctx.client();
      const { project, service } = await resolveApp(client, appQuery, options.service);
      const t = await client.tunnels.stop({ id: service.id });
      if (ctx.printJson(t)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Stopped tunnel for ${ctx.style.bold(project.name)}.`);
      return 0;
    }

    case "remove":
    case "rm":
    case "delete": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery) throw new UsageError("Usage: selfhost tunnel remove <app>");
      const client = await ctx.client();
      const { project, service } = await resolveApp(client, appQuery, options.service);
      const t = await client.tunnels.remove({ id: service.id });
      if (ctx.printJson(t)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Removed tunnel for ${ctx.style.bold(project.name)}.`);
      return 0;
    }

    default:
      throw new UsageError(`Unknown tunnel subcommand "${sub}". Use: status, start, stop, remove.`);
  }
}

/** `selfhost domains <list|add|remove|settings>` */
export async function runDomainsCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (!sub) {
    throw new UsageError("Usage: selfhost domains <list|add|remove|settings> ...");
  }

  switch (sub) {
    case "list":
    case "ls": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery) throw new UsageError("Usage: selfhost domains list <app>");
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const list = await client.domains.list({ id: service.id });
      if (ctx.printJson(list)) return 0;
      if (list.length === 0) {
        ctx.out.log("No domains configured for this app.");
        return 0;
      }
      const rows = list.map((d) => [
        d.hostname,
        colorStatus(d.state, ctx.style),
        d.message ?? "—",
        d.id,
      ]);
      for (const line of formatTable(["HOSTNAME", "STATE", "NOTE", "ID"], rows, ctx.style)) {
        ctx.out.log(line);
      }
      return 0;
    }

    case "add": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const [appQuery, hostname] = positionals;
      if (!appQuery || !hostname) {
        throw new UsageError("Usage: selfhost domains add <app> <hostname>");
      }
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const domain = await client.domains.add({ id: service.id, hostname });
      if (ctx.printJson(domain)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Added domain ${ctx.style.bold(domain.hostname)} (${colorStatus(domain.state, ctx.style)}).`,
      );
      return 0;
    }

    case "remove":
    case "rm":
    case "delete": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const [appQuery, domainQuery] = positionals;
      if (!appQuery || !domainQuery) {
        throw new UsageError("Usage: selfhost domains remove <app> <hostname|id>");
      }
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const domain = await resolveDomain(client, service.id, domainQuery);
      const res = await client.domains.remove({ id: service.id, domainId: domain.id });
      if (ctx.printJson(res)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Removed domain ${ctx.style.bold(domain.hostname)}.`);
      return 0;
    }

    case "settings": {
      const [action, ...settingRest] = rest;
      const client = await ctx.client();
      if (action === "set") {
        const { options } = parseOptions(settingRest, {
          "http-port": { type: "string" },
          "https-port": { type: "string" },
          email: { type: "string" },
        });
        const current = await client.domains.settings();
        const httpPort =
          parseIntOption(options["http-port"], "--http-port", { min: 1, max: 65535 }) ??
          current.settings.httpPort;
        const httpsPort =
          parseIntOption(options["https-port"], "--https-port", { min: 1, max: 65535 }) ??
          current.settings.httpsPort;
        const email =
          options.email === undefined
            ? current.settings.email
            : options.email === "none" || options.email === ""
              ? null
              : options.email;
        const updated = await client.domains.setSettings({ httpPort, httpsPort, email });
        if (ctx.printJson(updated)) return 0;
        ctx.out.log(
          `${ctx.style.green("✓")} Updated domain settings (HTTP ${updated.settings.httpPort}, HTTPS ${updated.settings.httpsPort}).`,
        );
        return 0;
      }
      const state = await client.domains.settings();
      if (ctx.printJson(state)) return 0;
      const pairs: [string, string][] = [
        ["Caddy state", `${colorStatus(state.caddy.state, ctx.style)} (v${state.caddy.version})`],
        ["HTTP port", String(state.settings.httpPort)],
        ["HTTPS port", String(state.settings.httpsPort)],
        ["Cert email", state.settings.email ?? "—"],
      ];
      if (state.caddy.error) pairs.push(["Caddy error", ctx.style.red(state.caddy.error)]);
      for (const line of formatKeyValue(pairs, ctx.style)) ctx.out.log(line);
      return 0;
    }

    default:
      throw new UsageError(
        `Unknown domains subcommand "${sub}". Use: list, add, remove, settings.`,
      );
  }
}
