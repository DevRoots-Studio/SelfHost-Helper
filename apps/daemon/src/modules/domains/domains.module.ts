import path from "node:path";
import {
  Inject,
  Logger,
  Module,
  type BeforeApplicationShutdown,
  type OnApplicationBootstrap,
} from "@nestjs/common";
import type { Store } from "@selfhost/db";
import { DAEMON_CONFIG, type DaemonConfig } from "../../core/config.js";
import { STORE } from "../../database/database.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { ServiceRemovals } from "../projects/runtime/service-removals.js";
import { RemoteAccessModule } from "../remote-access/remote-access.module.js";
import { RemoteAccessService } from "../remote-access/remote-access.service.js";
import { installCaddy } from "./caddy-install.js";
import { CaddyProcess } from "./caddy-process.js";
import { DomainsController } from "./domains.controller.js";
import { DomainsService } from "./domains.service.js";

class DomainsLifecycle implements OnApplicationBootstrap, BeforeApplicationShutdown {
  readonly #log = new Logger("Domains");
  #unsubscribe: (() => void) | undefined;
  constructor(
    @Inject(DomainsService) private readonly domains: DomainsService,
    @Inject(CaddyProcess) private readonly caddy: CaddyProcess,
    @Inject(ServiceRemovals) private readonly removals: ServiceRemovals,
  ) {}

  onApplicationBootstrap(): void {
    this.#unsubscribe = this.removals.on((ids) => {
      this.domains
        .forget(ids)
        .catch((e: unknown) => this.#log.warn(`Couldn't drop domains: ${String(e)}`));
    });
    this.domains
      .apply()
      .catch((e: unknown) => this.#log.warn(`Couldn't start Caddy: ${String(e)}`));
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.#unsubscribe?.();
    await this.caddy.shutdown();
  }
}

/** Apps' domains with automatic HTTPS, through a managed Caddy (ADR-0025, ADR-0052). */
@Module({
  imports: [ProjectsModule, RemoteAccessModule],
  providers: [
    {
      provide: CaddyProcess,
      inject: [DAEMON_CONFIG],
      useFactory: (config: DaemonConfig) => {
        const log = new Logger("Caddy");
        return new CaddyProcess({
          dataDir: config.dataDir,
          executable: () =>
            installCaddy({
              dir: path.join(config.dataDir, "tools", "caddy"),
              ...(process.env.SELFHOST_CADDY_MIRROR && {
                mirror: process.env.SELFHOST_CADDY_MIRROR,
              }),
              fetch: globalThis.fetch,
              signal: AbortSignal.timeout(180_000),
              log: (line) => log.log(line),
            }),
        });
      },
    },
    {
      provide: DomainsService,
      inject: [STORE, CaddyProcess, DAEMON_CONFIG, RemoteAccessService],
      useFactory: (
        store: Store,
        caddy: CaddyProcess,
        config: DaemonConfig,
        remote: RemoteAccessService,
      ) =>
        new DomainsService({
          store,
          caddy,
          dataDir: config.dataDir,
          reservedSubdomains: () => remote.activeSubdomains(),
        }),
    },
    DomainsLifecycle,
  ],
  controllers: [DomainsController],
})
export class DomainsModule {}
