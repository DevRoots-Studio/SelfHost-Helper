import path from "node:path";
import {
  Inject,
  Logger,
  Module,
  type OnApplicationBootstrap,
  type OnModuleInit,
  type OnApplicationShutdown,
} from "@nestjs/common";
import { identityQueries, type Store } from "@selfhost/db";
import { DockerDriver, createDockerCli } from "@selfhost/driver-docker";
import { NativeDriver, definedEnv } from "@selfhost/driver-native";
import { DAEMON_CONFIG, type DaemonConfig } from "../../core/config.js";
import { EventBus } from "../../core/events/event-bus.js";
import { JobQueue } from "../../core/jobs/job-queue.js";
import { STORE } from "../../database/database.module.js";
import { findExecutable } from "../../core/tools/find-executable.js";
import { runtimeProviders } from "../toolchain/runtimes/providers.js";
import { Runtimes } from "../toolchain/runtimes/runtimes.js";
import { ToolchainModule } from "../toolchain/toolchain.module.js";
import { ToolchainService } from "../toolchain/toolchain.service.js";
import {
  CategoriesController,
  ProjectsController,
  ServicesController,
} from "./controllers/index.js";
import { ProjectsService } from "./projects.service.js";
import { DeploymentRunner } from "./runtime/deployment-runner.js";
import { currentDriverProblem } from "./runtime/driver-problems.js";
import { ServiceRemovals } from "./runtime/service-removals.js";
import { SupervisorLink, bundledSupervisor } from "./runtime/supervisor-link.js";
import { SecretBox } from "../../core/secrets/secret-box.js";

/** Apps (and console commands) run with the daemon's environment minus its own settings. */
export function appBaseEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(definedEnv(process.env)).filter(([key]) => !key.startsWith("SELFHOST_")),
  );
}

class ProjectsLifecycle implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  readonly #log = new Logger("Projects");

  constructor(
    @Inject(STORE) private readonly store: Store,
    @Inject(DeploymentRunner) private readonly runner: DeploymentRunner,
    @Inject(SupervisorLink) private readonly link: SupervisorLink,
  ) {}

  /** Before the job queue starts, so deployments interrupted by a restart resume. */
  onModuleInit(): void {
    this.runner.registerJobs();
  }

  onApplicationBootstrap(): void {
    // In the background: startup never waits on apps (03-daemon).
    void (async () => {
      const ws = await this.store.run((db) => identityQueries(this.store.t).getWorkspace(db));
      if (!ws) return;
      this.link.onState((state) => {
        this.runner.onProcessState(ws.id, state).catch((e: unknown) => this.#log.error(e));
      });
      await this.runner.reconcile(ws.id);
    })().catch((error: unknown) => this.#log.error(`Couldn't reconcile apps: ${String(error)}`));
  }

  async onApplicationShutdown(): Promise<void> {
    // Apps keep running under the supervisor, and containers in Docker, while the daemon is away
    // (ADR-0013); only copying their output stops.
    this.runner.shutdown();
    await this.link.close();
  }
}

@Module({
  imports: [ToolchainModule],
  providers: [
    {
      provide: SupervisorLink,
      inject: [DAEMON_CONFIG],
      useFactory: (config: DaemonConfig) =>
        new SupervisorLink(bundledSupervisor(config.supervisorPipe, config.selfLaunch)),
    },
    { provide: ServiceRemovals, useValue: new ServiceRemovals() },
    {
      provide: Runtimes,
      inject: [DAEMON_CONFIG],
      useFactory: (config: DaemonConfig) =>
        // The single-file engine isn't a Node that apps could fall back to.
        new Runtimes(runtimeProviders(config.dataDir, { systemNode: !config.selfLaunch })),
    },
    {
      // Also outside a reduced PATH (10-toolchain); plain "docker" when not found yet.
      provide: DockerDriver,
      useFactory: () =>
        new DockerDriver({ cli: createDockerCli(findExecutable("docker") ?? "docker") }),
    },
    {
      provide: DeploymentRunner,
      inject: [
        DAEMON_CONFIG,
        STORE,
        SupervisorLink,
        SecretBox,
        Runtimes,
        JobQueue,
        EventBus,
        ToolchainService,
        DockerDriver,
      ],
      useFactory: (
        config: DaemonConfig,
        store: Store,
        link: SupervisorLink,
        secrets: SecretBox,
        runtimes: Runtimes,
        jobs: JobQueue,
        events: EventBus,
        toolchain: ToolchainService,
        docker: DockerDriver,
      ) => {
        const native = new NativeDriver({
          supervisor: () => link.get(),
          runtimes,
          baseEnv: appBaseEnv(),
          ...(config.selfLaunch && {
            staticServer: {
              command: config.selfLaunch.command,
              args: [...config.selfLaunch.args, "static-server"],
            },
          }),
        });
        return new DeploymentRunner({
          store,
          drivers: { native, docker },
          driverProblem: (id) => currentDriverProblem(id, toolchain),
          secrets,
          jobs,
          events,
          logsDir: path.join(config.dataDir, "logs"),
          processStates: async () => {
            try {
              const processes = await (await link.get()).list();
              return new Map(processes.map((p) => [p.id, p]));
            } catch {
              return undefined;
            }
          },
        });
      },
    },
    {
      provide: ProjectsService,
      inject: [STORE, DeploymentRunner, SecretBox, ServiceRemovals, EventBus, DAEMON_CONFIG],
      useFactory: (
        store: Store,
        runner: DeploymentRunner,
        secrets: SecretBox,
        removals: ServiceRemovals,
        events: EventBus,
        config: DaemonConfig,
      ) =>
        new ProjectsService(
          store,
          runner,
          secrets,
          removals,
          events,
          Date.now,
          config.appPorts,
          path.join(config.dataDir, "databases"),
        ),
    },
    ProjectsLifecycle,
  ],
  controllers: [ProjectsController, ServicesController, CategoriesController],
  exports: [
    SupervisorLink,
    DeploymentRunner,
    DockerDriver,
    Runtimes,
    ServiceRemovals,
    ProjectsService,
  ],
})
export class ProjectsModule {}
