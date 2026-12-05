import {
  Inject,
  Logger,
  Module,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  type OnModuleInit,
} from "@nestjs/common";
import { identityQueries, type Store } from "@selfhost/db";
import { EventBus } from "../../core/events/event-bus.js";
import { JobQueue } from "../../core/jobs/job-queue.js";
import { findExecutable } from "../../core/tools/find-executable.js";
import { STORE } from "../../database/database.module.js";
import { ProjectsModule, appBaseEnv } from "../projects/projects.module.js";
import { DeploymentRunner } from "../projects/runtime/deployment-runner.js";
import { ServiceRemovals } from "../projects/runtime/service-removals.js";
import { GitCli } from "../workbench/git/git-cli.js";
import { AutomationStore } from "./automation-store.js";
import { AutomationService } from "./automation.service.js";
import { AutomationController } from "./controllers/automation.controller.js";
import { GitRemote } from "./git-watch/git-remote.js";
import { GitWatcher } from "./git-watch/git-watcher.js";
import { Scheduler } from "./schedules/scheduler.js";

class AutomationLifecycle implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  readonly #log = new Logger("Automation");
  #unsubscribe: (() => void) | undefined;

  constructor(
    @Inject(STORE) private readonly store: Store,
    @Inject(Scheduler) private readonly scheduler: Scheduler,
    @Inject(GitWatcher) private readonly watcher: GitWatcher,
    @Inject(ServiceRemovals) private readonly removals: ServiceRemovals,
  ) {}

  /** Before the job queue starts, so runs that came due while the engine was off go once. */
  onModuleInit(): void {
    this.scheduler.registerJobs();
  }

  onApplicationBootstrap(): void {
    this.#unsubscribe = this.removals.on((ids) => this.watcher.forget(ids));
    // In the background: startup never waits on remotes (03-daemon).
    void (async () => {
      const ws = await this.store.run((db) => identityQueries(this.store.t).getWorkspace(db));
      if (!ws) return;
      await this.scheduler.reconcile(ws.id);
      await this.watcher.start(ws.id);
    })().catch((error: unknown) =>
      this.#log.error(`Couldn't start automatic deployments: ${String(error)}`),
    );
  }

  onApplicationShutdown(): void {
    this.#unsubscribe?.();
    this.watcher.stop();
  }
}

/** Automatic deployments: push-to-deploy (ADR-0034) and scheduled redeploys (ADR-0047). */
@Module({
  imports: [ProjectsModule],
  providers: [
    {
      provide: AutomationStore,
      inject: [STORE, DeploymentRunner, EventBus],
      useFactory: (store: Store, runner: DeploymentRunner, events: EventBus) =>
        new AutomationStore(store, runner, events),
    },
    {
      provide: GitRemote,
      useFactory: () => {
        // Looked up again while missing, so installing Git later works without a restart.
        let git: string | undefined;
        return new GitRemote(new GitCli(() => (git ??= findExecutable("git")), appBaseEnv));
      },
    },
    {
      provide: GitWatcher,
      inject: [AutomationStore, GitRemote],
      useFactory: (automation: AutomationStore, remote: GitRemote) => {
        const log = new Logger("Automation");
        return new GitWatcher({
          automation,
          remote,
          onError: (error) => log.error(`A Git check failed: ${String(error)}`),
        });
      },
    },
    {
      provide: Scheduler,
      inject: [AutomationStore, JobQueue],
      useFactory: (automation: AutomationStore, jobs: JobQueue) => new Scheduler(automation, jobs),
    },
    {
      provide: AutomationService,
      inject: [AutomationStore, GitRemote, GitWatcher, Scheduler, DeploymentRunner],
      useFactory: (
        automation: AutomationStore,
        remote: GitRemote,
        watcher: GitWatcher,
        scheduler: Scheduler,
        runner: DeploymentRunner,
      ) => new AutomationService(automation, remote, watcher, scheduler, runner),
    },
    AutomationLifecycle,
  ],
  controllers: [AutomationController],
})
export class AutomationModule {}
