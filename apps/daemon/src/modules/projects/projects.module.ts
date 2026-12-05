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
import { NodeRuntimeProvider } from "../toolchain/runtimes/node-runtime.js";
import { DotnetRuntimeProvider } from "../toolchain/runtimes/dotnet-runtime.js";
import { GoRuntimeProvider } from "../toolchain/runtimes/go-runtime.js";
import { JavaRuntimeProvider } from "../toolchain/runtimes/java-runtime.js";
import { PhpRuntimeProvider } from "../toolchain/runtimes/php-runtime.js";
import { PythonRuntimeProvider } from "../toolchain/runtimes/python-runtime.js";
import { RubyRuntimeProvider } from "../toolchain/runtimes/ruby-runtime.js";
import { RustRuntimeProvider } from "../toolchain/runtimes/rust-runtime.js";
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
        new SupervisorLink(bundledSupervisor(config.supervisorPipe)),
    },
    { provide: ServiceRemovals, useValue: new ServiceRemovals() },
    {
      provide: Runtimes,
      inject: [DAEMON_CONFIG],
      useFactory: (config: DaemonConfig) =>
        new Runtimes({
          node: new NodeRuntimeProvider({
            dataDir: config.dataDir,
            ...(process.env.SELFHOST_NODE_MIRROR && { mirror: process.env.SELFHOST_NODE_MIRROR }),
            systemNode: { executable: process.execPath, version: process.versions.node },
          }),
          python: new PythonRuntimeProvider({
            dataDir: config.dataDir,
            ...(process.env.SELFHOST_UV_MIRROR && { uvMirror: process.env.SELFHOST_UV_MIRROR }),
          }),
          go: new GoRuntimeProvider({
            dataDir: config.dataDir,
            ...(process.env.SELFHOST_GO_MIRROR && { mirror: process.env.SELFHOST_GO_MIRROR }),
          }),
          java: new JavaRuntimeProvider({
            dataDir: config.dataDir,
            ...(process.env.SELFHOST_JAVA_API && { api: process.env.SELFHOST_JAVA_API }),
            ...(process.env.SELFHOST_MAVEN_MIRROR && {
              mavenMirror: process.env.SELFHOST_MAVEN_MIRROR,
            }),
            ...(process.env.SELFHOST_GRADLE_MIRROR && {
              gradleMirror: process.env.SELFHOST_GRADLE_MIRROR,
            }),
          }),
          dotnet: new DotnetRuntimeProvider({
            dataDir: config.dataDir,
            ...(process.env.SELFHOST_DOTNET_METADATA && {
              metadata: process.env.SELFHOST_DOTNET_METADATA,
            }),
          }),
          ruby: new RubyRuntimeProvider({
            dataDir: config.dataDir,
            ...(process.env.SELFHOST_RUBY_MIRROR && { mirror: process.env.SELFHOST_RUBY_MIRROR }),
          }),
          rust: new RustRuntimeProvider({
            dataDir: config.dataDir,
            ...(process.env.SELFHOST_RUSTUP_DIST && { dist: process.env.SELFHOST_RUSTUP_DIST }),
          }),
          php: new PhpRuntimeProvider({
            dataDir: config.dataDir,
            ...(process.env.SELFHOST_PHP_MIRROR && { staticDist: process.env.SELFHOST_PHP_MIRROR }),
            ...(process.env.SELFHOST_PHP_WINDOWS_MIRROR && {
              windowsDist: process.env.SELFHOST_PHP_WINDOWS_MIRROR,
            }),
          }),
        }),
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
      ) => new ProjectsService(store, runner, secrets, removals, events, Date.now, config.appPorts),
    },
    ProjectsLifecycle,
  ],
  controllers: [ProjectsController, ServicesController, CategoriesController],
  exports: [SupervisorLink, DeploymentRunner, DockerDriver, Runtimes, ServiceRemovals],
})
export class ProjectsModule {}
