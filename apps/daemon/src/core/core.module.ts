import {
  Global,
  Inject,
  Logger,
  Module,
  type BeforeApplicationShutdown,
  type OnApplicationBootstrap,
} from "@nestjs/common";
import type { Store } from "@selfhost/db";
import { STORE } from "../database/database.module.js";
import { EventBus } from "./events/event-bus.js";
import { JobQueue } from "./jobs/job-queue.js";

class CoreLifecycle implements OnApplicationBootstrap, BeforeApplicationShutdown {
  constructor(
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(EventBus) private readonly events: EventBus,
  ) {}

  /** After every module registered its job handlers in `onModuleInit` (startup steps 4 and 8). */
  async onApplicationBootstrap(): Promise<void> {
    await this.jobs.start();
  }

  /** Before modules close (and the database with them): let running jobs finish or pause them. */
  async beforeApplicationShutdown(): Promise<void> {
    await this.jobs.stop(5000);
    await this.events.idle();
  }
}

/** The event bus and job queue every module builds on (ADR-0023). */
@Global()
@Module({
  providers: [
    {
      provide: EventBus,
      useFactory: () => {
        const log = new Logger("Events");
        return new EventBus({
          onError: (error, event) =>
            log.error(`A ${event.type} subscriber failed: ${String(error)}`),
        });
      },
    },
    {
      provide: JobQueue,
      inject: [STORE, EventBus],
      useFactory: (store: Store, events: EventBus) => {
        const log = new Logger("Jobs");
        return new JobQueue({ store, events, onError: (error) => log.error(String(error)) });
      },
    },
    CoreLifecycle,
  ],
  exports: [EventBus, JobQueue],
})
export class CoreModule {}
