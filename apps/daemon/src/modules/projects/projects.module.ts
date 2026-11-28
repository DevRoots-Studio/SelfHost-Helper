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
import { NativeDriver, definedEnv } from "@selfhost/driver-native";
import { DAEMON_CONFIG, type DaemonConfig } from "../../core/config.js";
import { EventBus } from "../../core/events/event-bus.js";
import { JobQueue } from "../../core/jobs/job-queue.js";
import { STORE } from "../../database/database.module.js";
import { NodeRuntimeProvider } from "../toolchain/runtimes/node-runtime.js";
import { ProjectsController, ServicesController } from "./controllers/index.js";
import { ProjectsService } from "./projects.service.js";
import { DeploymentRunner } from "./runtime/deployment-runner.js";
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
    // Apps keep running under the supervisor while the daemon is away (ADR-0013).
    await this.link.close();
  }
}

@Module({
  providers: [
    {
      provide: SupervisorLink,
      inject: [DAEMON_CONFIG],
      useFactory: (config: DaemonConfig) =>
        new SupervisorLink(bundledSupervisor(config.supervisorPipe)),
    },
    {
      provide: SecretBox,
      inject: [DAEMON_CONFIG],
      useFactory: (config: DaemonConfig) => SecretBox.fromDataDir(config.dataDir),
    },
    { provide: ServiceRemovals, useValue: new ServiceRemovals() },
    {
      provide: NodeRuntimeProvider,
      inject: [DAEMON_CONFIG],
      useFactory: (config: DaemonConfig) =>
        new NodeRuntimeProvider({
          dataDir: config.dataDir,
          ...(process.env.SELFHOST_NODE_MIRROR && { mirror: process.env.SELFHOST_NODE_MIRROR }),
          systemNode: { executable: process.execPath, version: process.versions.node },
        }),
    },
    {
      provide: DeploymentRunner,
      inject: [
        DAEMON_CONFIG,
        STORE,
        SupervisorLink,
        SecretBox,
        NodeRuntimeProvider,
        JobQueue,
        EventBus,
      ],
      useFactory: (
        config: DaemonConfig,
        store: Store,
        link: SupervisorLink,
        secrets: SecretBox,
        runtimes: NodeRuntimeProvider,
        jobs: JobQueue,
        events: EventBus,
      ) => {
        const driver = new NativeDriver({
          supervisor: () => link.get(),
          runtimes,
          baseEnv: appBaseEnv(),
        });
        return new DeploymentRunner({
          store,
          driver,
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
      inject: [STORE, DeploymentRunner, SecretBox, ServiceRemovals, EventBus],
      useFactory: (
        store: Store,
        runner: DeploymentRunner,
        secrets: SecretBox,
        removals: ServiceRemovals,
        events: EventBus,
      ) => new ProjectsService(store, runner, secrets, removals, events),
    },
    ProjectsLifecycle,
  ],
  controllers: [ProjectsController, ServicesController],
  exports: [SupervisorLink, DeploymentRunner, SecretBox, NodeRuntimeProvider, ServiceRemovals],
})
export class ProjectsModule {}
