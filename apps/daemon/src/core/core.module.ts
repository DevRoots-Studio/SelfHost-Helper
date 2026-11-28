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
import { DAEMON_CONFIG, type DaemonConfig } from "./config.js";
import { EventBus } from "./events/event-bus.js";
import { JobQueue } from "./jobs/job-queue.js";
import { SecretBox } from "./secrets/secret-box.js";
import { loadSecretKey, systemKeychain } from "./secrets/secret-key.js";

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

/** What every module builds on: the event bus and job queue (ADR-0023) and the secrets box. */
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
    {
      provide: SecretBox,
      inject: [DAEMON_CONFIG],
      useFactory: async (config: DaemonConfig) => {
        const { key, source } = await loadSecretKey({
          dataDir: config.dataDir,
          keychain: config.secretStore === "file" ? undefined : await systemKeychain(),
        });
        new Logger("Secrets").log(
          source === "keychain"
            ? "Secrets key in the system keychain"
            : source === "environment"
              ? "Secrets key from SELFHOST_SECRET_KEY"
              : "Secrets key in the data folder (no system keychain)",
        );
        return new SecretBox(key);
      },
    },
    CoreLifecycle,
  ],
  exports: [EventBus, JobQueue, SecretBox],
})
export class CoreModule {}
