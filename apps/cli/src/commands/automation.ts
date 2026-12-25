/** Automatic deployments (ADR-0034, ADR-0048): Git polling, webhooks, and schedules. */
import type { GitWatchMode, Schedule } from "@selfhost/contracts";
import { parseIntOption, parseOptions, UsageError } from "../core/args.js";
import type { CliContext } from "../core/context.js";
import {
  colorStatus,
  formatKeyValue,
  formatRelativeTime,
  formatTimestamp,
} from "../core/format.js";
import { resolveApp } from "../core/resolve.js";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function formatSchedule(s: Schedule | null): string {
  if (!s) return "off";
  if (s.kind === "daily") return `daily at ${s.time}`;
  if (s.kind === "weekly") return `weekly on ${DAY_NAMES[s.day] ?? s.day} at ${s.time}`;
  return `cron "${s.expression}"`;
}

/** `selfhost automation <status|git|schedule|webhook|check|deploy-pending> <app> ...` */
export async function runAutomationCommand(
  ctx: CliContext,
  argv: readonly string[],
): Promise<number> {
  const [sub, ...rest] = argv;
  if (!sub) {
    throw new UsageError(
      "Usage: selfhost automation <status|git|schedule|webhook|check|deploy-pending> <app> [options]",
    );
  }

  switch (sub) {
    case "status":
    case "get": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery) throw new UsageError("Usage: selfhost automation status <app>");
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const auto = await client.automation.get({ id: service.id });
      if (ctx.printJson(auto)) return 0;

      const pairs: [string, string][] = [
        ["Git watch", auto.git.mode],
        ["Tracking", auto.git.tracking ?? auto.git.branch ?? "auto"],
        ["Poll interval", `${auto.git.intervalMinutes} min`],
        [
          "Last checked",
          auto.git.lastCheckedAt ? formatRelativeTime(auto.git.lastCheckedAt) : "never",
        ],
        ["Next check", auto.git.nextCheckAt ? formatRelativeTime(auto.git.nextCheckAt) : "—"],
        [
          "Pending commits",
          auto.git.pending
            ? `${auto.git.pending.count} (${auto.git.pending.latest.commit.slice(0, 7)} ${auto.git.pending.latest.subject})`
            : "none",
        ],
        [
          "Webhook",
          auto.git.webhook
            ? `${auto.git.webhook.path}${auto.git.webhook.lastDeliveryAt ? ` (last delivery ${formatRelativeTime(auto.git.webhook.lastDeliveryAt)})` : ""}`
            : "none",
        ],
      ];
      if (auto.git.error) pairs.push(["Git error", ctx.style.red(auto.git.error)]);
      pairs.push(
        ["Schedule", `${formatSchedule(auto.schedule.schedule)} (${auto.schedule.timeZone})`],
        ["Next run", auto.schedule.nextRunAt ? formatTimestamp(auto.schedule.nextRunAt) : "—"],
        [
          "Last run",
          auto.schedule.lastRunAt
            ? `${formatTimestamp(auto.schedule.lastRunAt)}${auto.schedule.lastResult ? ` — ${auto.schedule.lastResult}` : ""}`
            : "never",
        ],
      );
      for (const line of formatKeyValue(pairs, ctx.style)) ctx.out.log(line);
      return 0;
    }

    case "git": {
      const { options, positionals } = parseOptions(rest, {
        mode: { type: "string", short: "m" },
        branch: { type: "string", short: "b" },
        interval: { type: "string", short: "i" },
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery || !options.mode) {
        throw new UsageError(
          "Usage: selfhost automation git <app> --mode off|deploy|notify [--branch <name|auto>] [--interval <minutes>]",
        );
      }
      const mode = options.mode.toLowerCase();
      if (mode !== "off" && mode !== "deploy" && mode !== "notify") {
        throw new UsageError('Option "--mode" must be off, deploy, or notify.');
      }
      const intervalMinutes =
        parseIntOption(options.interval, "--interval", { min: 1, max: 1440 }) ?? 5;
      const branch =
        !options.branch || options.branch === "auto" || options.branch === "none"
          ? null
          : options.branch;
      const client = await ctx.client();
      const { project, service } = await resolveApp(client, appQuery, options.service);
      const auto = await client.automation.setGit({
        id: service.id,
        mode: mode as GitWatchMode,
        branch,
        intervalMinutes,
      });
      if (ctx.printJson(auto)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Push-to-deploy for ${ctx.style.bold(project.name)} set to ${auto.git.mode} (every ${auto.git.intervalMinutes} min).`,
      );
      return 0;
    }

    case "schedule": {
      const { options, positionals } = parseOptions(rest, {
        daily: { type: "string" },
        weekly: { type: "string" },
        day: { type: "string" },
        cron: { type: "string" },
        off: { type: "boolean" },
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery) {
        throw new UsageError(
          'Usage: selfhost automation schedule <app> (--daily HH:MM | --weekly HH:MM --day 0-6 | --cron "0 3 * * *" | --off)',
        );
      }
      let schedule: Schedule | null;
      if (options.off) {
        schedule = null;
      } else if (options.daily) {
        schedule = { kind: "daily", time: options.daily };
      } else if (options.weekly) {
        const day = parseIntOption(options.day, "--day", { min: 0, max: 6 });
        if (day === undefined) {
          throw new UsageError(
            'Weekly schedules require "--day <0-6>" (0 = Sunday, 6 = Saturday).',
          );
        }
        schedule = { kind: "weekly", day, time: options.weekly };
      } else if (options.cron) {
        schedule = { kind: "cron", expression: options.cron };
      } else {
        throw new UsageError("Provide --daily, --weekly (+ --day), --cron, or --off.");
      }

      const client = await ctx.client();
      const { project, service } = await resolveApp(client, appQuery, options.service);
      const auto = await client.automation.setSchedule({ id: service.id, schedule });
      if (ctx.printJson(auto)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Schedule for ${ctx.style.bold(project.name)}: ${formatSchedule(auto.schedule.schedule)}.`,
      );
      return 0;
    }

    case "webhook": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const [appQuery, action] = positionals;
      if (!appQuery || (action !== "create" && action !== "rotate" && action !== "remove")) {
        throw new UsageError("Usage: selfhost automation webhook <app> <create|rotate|remove>");
      }
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const res = await client.automation.setWebhook({ id: service.id, action });
      if (ctx.printJson(res)) return 0;
      if (action === "remove") {
        ctx.out.log(`${ctx.style.green("✓")} Removed webhook.`);
      } else {
        ctx.out.log(
          `${ctx.style.green("✓")} Webhook ${action === "create" ? "created" : "rotated"}.`,
        );
        if (res.automation.git.webhook) {
          ctx.out.log(`  Path:   ${res.automation.git.webhook.path}`);
        }
        if (res.secret) {
          ctx.out.log(`  Secret: ${res.secret}`);
          ctx.out.log(ctx.style.dim("  Save this secret now — it is shown only once."));
        }
      }
      return 0;
    }

    case "check": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery) throw new UsageError("Usage: selfhost automation check <app>");
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const auto = await client.automation.check({ id: service.id });
      if (ctx.printJson(auto)) return 0;
      if (auto.git.error) {
        ctx.out.error(`Check failed: ${auto.git.error}`);
        return 1;
      }
      ctx.out.log(
        auto.git.pending
          ? `${auto.git.pending.count} commit(s) waiting (${auto.git.pending.latest.commit.slice(0, 7)} ${auto.git.pending.latest.subject}).`
          : `${ctx.style.green("✓")} Up to date.`,
      );
      return 0;
    }

    case "deploy-pending": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery) throw new UsageError("Usage: selfhost automation deploy-pending <app>");
      const client = await ctx.client();
      const { project, service } = await resolveApp(client, appQuery, options.service);
      const dep = await client.automation.deployPending({ id: service.id });
      if (ctx.printJson(dep)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Started deployment #${dep.number} for ${ctx.style.bold(project.name)} (${colorStatus(dep.state, ctx.style)}).`,
      );
      return 0;
    }

    default:
      throw new UsageError(
        `Unknown automation subcommand "${sub}". Use: status, git, schedule, webhook, check, deploy-pending.`,
      );
  }
}
