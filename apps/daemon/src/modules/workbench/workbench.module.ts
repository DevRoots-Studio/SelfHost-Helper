import path from "node:path";
import {
  type BeforeApplicationShutdown,
  Inject,
  Logger,
  Module,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from "@nestjs/common";
import { identityQueries, projectQueries, type Store } from "@selfhost/db";
import { DockerDriver } from "@selfhost/driver-docker";
import { EventBus } from "../../core/events/event-bus.js";
import { DAEMON_CONFIG, type DaemonConfig } from "../../core/config.js";
import { STORE } from "../../database/database.module.js";
import { ProjectsModule, appBaseEnv } from "../projects/projects.module.js";
import { ServiceRemovals } from "../projects/runtime/service-removals.js";
import { SupervisorLink } from "../projects/runtime/supervisor-link.js";
import { SecretBox } from "../../core/secrets/secret-box.js";
import { Runtimes } from "../toolchain/runtimes/runtimes.js";
import { AppContext } from "./app-context.js";
import { findExecutable } from "../../core/tools/find-executable.js";
import { GitCli } from "./git/git-cli.js";
import { GitService } from "./git/git.service.js";
import {
  FilesController,
  GitController,
  StatsController,
  TerminalController,
  TunnelsController,
} from "./controllers/index.js";
import { AppFilesService } from "./files/app-files.service.js";
import { MetricsHistory } from "./stats/metrics-history.js";
import { installRipgrep } from "./search/ripgrep-install.js";
import { SearchService } from "./search/search.service.js";
import { StatsService } from "./stats/stats.service.js";
import { TerminalService } from "./terminal/terminal.service.js";
import { Cloudflared } from "./tunnels/cloudflared.js";
import { TunnelsService } from "./tunnels/tunnels.service.js";

class WorkbenchLifecycle
  implements OnApplicationBootstrap, BeforeApplicationShutdown, OnApplicationShutdown
{
  readonly #log = new Logger("Workbench");
  #unsubscribe: (() => void) | undefined;

  constructor(
    @Inject(STORE) private readonly store: Store,
    @Inject(TerminalService) private readonly terminal: TerminalService,
    @Inject(TunnelsService) private readonly tunnels: TunnelsService,
    @Inject(ServiceRemovals) private readonly removals: ServiceRemovals,
    @Inject(StatsService) private readonly stats: StatsService,
  ) {}

  onApplicationBootstrap(): void {
    this.#unsubscribe = this.removals.on((ids) => {
      this.terminal.forget(ids);
      this.tunnels.forget(ids);
      this.stats.forget(ids);
    });
    // Running apps' CPU and memory are recorded from now on (ADR-0050).
    this.stats.start();
    void (async () => {
      const ws = await this.store.run((db) => identityQueries(this.store.t).getWorkspace(db));
      if (ws) await this.tunnels.resume(ws.id);
    })().catch((error: unknown) => this.#log.error(`Couldn't resume tunnels: ${String(error)}`));
  }

  // Before any module's onApplicationShutdown: the database and the supervisor link close there,
  // and the last minutes of metrics must be written (and sampling stopped) while they're open.
  async beforeApplicationShutdown(): Promise<void> {
    await this.stats.shutdown();
  }

  onApplicationShutdown(): void {
    this.#unsubscribe?.();
    this.terminal.shutdown();
    this.tunnels.shutdown();
  }
}

/** Working on an app in place: its files, a console, and a public address (16-v0-feature-parity). */
@Module({
  imports: [ProjectsModule],
  providers: [
    { provide: AppContext, inject: [STORE], useFactory: (store: Store) => new AppContext(store) },
    {
      provide: AppFilesService,
      inject: [AppContext],
      useFactory: (ctx: AppContext) => new AppFilesService(ctx),
    },
    {
      provide: TerminalService,
      inject: [AppContext, SecretBox, Runtimes],
      useFactory: (ctx: AppContext, secrets: SecretBox, runtimes: Runtimes) =>
        new TerminalService({ ctx, secrets, runtimes, baseEnv: appBaseEnv }),
    },
    {
      provide: TunnelsService,
      inject: [AppContext, SecretBox, DAEMON_CONFIG, EventBus],
      useFactory: (ctx: AppContext, secrets: SecretBox, config: DaemonConfig, events: EventBus) =>
        new TunnelsService({
          ctx,
          secrets,
          events,
          cloudflared: new Cloudflared({
            dataDir: config.dataDir,
            ...(process.env.SELFHOST_CLOUDFLARED_URL && {
              baseUrl: process.env.SELFHOST_CLOUDFLARED_URL,
            }),
          }),
        }),
    },
    {
      provide: SearchService,
      inject: [AppContext, DAEMON_CONFIG],
      useFactory: (ctx: AppContext, config: DaemonConfig) => {
        const log = new Logger("Search");
        return new SearchService({
          ctx,
          // The managed ripgrep (downloaded once), else the computer's own, else the built-in search.
          ripgrep: async () => {
            try {
              return await installRipgrep({
                dir: path.join(config.dataDir, "tools", "ripgrep"),
                ...(process.env.SELFHOST_RIPGREP_MIRROR && {
                  mirror: process.env.SELFHOST_RIPGREP_MIRROR,
                }),
                fetch: globalThis.fetch,
                signal: AbortSignal.timeout(120_000),
                log: (line) => log.log(line),
              });
            } catch (error) {
              log.warn(`Couldn't get ripgrep: ${String(error)}`);
              return findExecutable("rg") ?? null;
            }
          },
        });
      },
    },
    {
      provide: StatsService,
      inject: [AppContext, SupervisorLink, DockerDriver, STORE],
      useFactory: (ctx: AppContext, link: SupervisorLink, docker: DockerDriver, store: Store) => {
        const processStates = async () => {
          try {
            const processes = await (await link.get()).list();
            return new Map(processes.map((p) => [p.id, p]));
          } catch {
            return undefined;
          }
        };
        return new StatsService({
          ctx,
          containers: (workspaceId) =>
            docker.sampleAll({ workspaceId, signal: AbortSignal.timeout(10_000) }),
          processStates,
          history: new MetricsHistory(store),
          // Native apps the supervisor runs; every Docker app (its container sample says if it's up).
          running: async () => {
            const ws = await store.run((db) => identityQueries(store.t).getWorkspace(db));
            if (!ws) return [];
            const services = await store.run((db) =>
              projectQueries(store.t).listServices(db, ws.id),
            );
            const states = await processStates();
            return services
              .filter((s) => {
                if (s.driver !== "native") return true;
                const state = states?.get(s.id)?.state;
                return state === "running" || state === "starting";
              })
              .map((s) => ({ id: s.id, workspaceId: s.workspaceId, driver: s.driver }));
          },
        });
      },
    },
    {
      provide: GitService,
      inject: [AppContext],
      useFactory: (ctx: AppContext) => {
        // Looked up again while missing, so installing Git later works without a restart.
        let git: string | undefined;
        const find = () => (git ??= findExecutable("git"));
        return new GitService(ctx, new GitCli(find, appBaseEnv));
      },
    },
    WorkbenchLifecycle,
  ],
  controllers: [
    FilesController,
    TerminalController,
    TunnelsController,
    StatsController,
    GitController,
  ],
})
export class WorkbenchModule {}
