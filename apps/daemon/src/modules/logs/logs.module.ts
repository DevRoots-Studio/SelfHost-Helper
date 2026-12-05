import {
  Controller,
  Inject,
  Logger,
  Module,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import type { Store } from "@selfhost/db";
import { DAEMON_CONFIG, type DaemonConfig } from "../../core/config.js";
import { STORE } from "../../database/database.module.js";
import { LogsService } from "./logs.service.js";

/** How often old logs are removed. Cheap: it only lists files. */
const SWEEP_EVERY_MS = 10 * 60_000;

@Controller()
export class LogsController {
  constructor(@Inject(LogsService) private readonly logs: LogsService) {}

  @Implement(contract.logs.retention)
  retention() {
    return implement(contract.logs.retention).handler(() => this.logs.retention());
  }

  @Implement(contract.logs.setRetention)
  setRetention() {
    return implement(contract.logs.setRetention).handler(async ({ input }) => {
      const saved = await this.logs.setRetention(input);
      // Apply the new limits now rather than at the next sweep.
      void this.logs.sweep().catch(() => undefined);
      return saved;
    });
  }
}

class LogsLifecycle implements OnApplicationBootstrap, OnApplicationShutdown {
  readonly #log = new Logger("Logs");
  #timer: NodeJS.Timeout | undefined;

  constructor(@Inject(LogsService) private readonly logs: LogsService) {}

  onApplicationBootstrap(): void {
    const run = () => this.logs.sweep().catch((e: unknown) => this.#log.error(String(e)));
    // In the background: startup never waits on it (03-daemon).
    setTimeout(() => void run(), 30_000).unref();
    this.#timer = setInterval(() => void run(), SWEEP_EVERY_MS);
    this.#timer.unref();
  }

  onApplicationShutdown(): void {
    clearInterval(this.#timer);
  }
}

/** Log retention (ADR-0028). */
@Module({
  providers: [
    {
      provide: LogsService,
      inject: [STORE, DAEMON_CONFIG],
      useFactory: (store: Store, config: DaemonConfig) => new LogsService(store, config),
    },
    LogsLifecycle,
  ],
  controllers: [LogsController],
})
export class LogsModule {}
