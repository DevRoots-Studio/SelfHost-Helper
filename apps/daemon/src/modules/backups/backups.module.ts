import { createRequire } from "node:module";
import {
  Inject,
  Logger,
  Module,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from "@nestjs/common";
import type { Store } from "@selfhost/db";
import { DAEMON_CONFIG, type DaemonConfig } from "../../core/config.js";
import { SecretBox } from "../../core/secrets/secret-box.js";
import { STORE } from "../../database/database.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { DeploymentRunner } from "../projects/runtime/deployment-runner.js";
import { BackupsController } from "./backups.controller.js";
import { BackupsService } from "./backups.service.js";

const { version } = createRequire(import.meta.url)("../../../package.json") as { version: string };

class BackupsLifecycle implements OnApplicationBootstrap, OnApplicationShutdown {
  readonly #log = new Logger("Backups");
  constructor(@Inject(BackupsService) private readonly backups: BackupsService) {}

  onApplicationBootstrap(): void {
    this.backups
      .schedule()
      .catch((e: unknown) => this.#log.warn(`Couldn't plan backups: ${String(e)}`));
  }

  onApplicationShutdown(): void {
    this.backups.stop();
  }
}

/** Workspace backups and restore (ADR-0051). */
@Module({
  imports: [ProjectsModule],
  providers: [
    {
      provide: BackupsService,
      inject: [STORE, SecretBox, DeploymentRunner, DAEMON_CONFIG],
      useFactory: (
        store: Store,
        secrets: SecretBox,
        runner: DeploymentRunner,
        config: DaemonConfig,
      ) =>
        new BackupsService({
          store,
          secrets,
          runner,
          dataDir: config.dataDir,
          engineVersion: version,
          // A graceful shutdown (the same as SIGTERM); the next start runs on the restored data.
          restart: () => {
            if (config.exitAfterRestore !== false) process.emit("SIGTERM");
          },
        }),
    },
    BackupsLifecycle,
  ],
  controllers: [BackupsController],
})
export class BackupsModule {}
