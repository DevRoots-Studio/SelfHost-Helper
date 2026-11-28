import {
  Controller,
  Inject,
  Module,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { DAEMON_CONFIG, type DaemonConfig } from "../../core/config.js";
import { ToolchainService } from "./toolchain.service.js";

@Controller()
export class ToolchainController {
  constructor(@Inject(ToolchainService) private readonly toolchain: ToolchainService) {}

  @Implement(contract.toolchain.get)
  get() {
    return implement(contract.toolchain.get).handler(() => this.toolchain.get());
  }

  @Implement(contract.toolchain.refresh)
  refresh() {
    return implement(contract.toolchain.refresh).handler(() => this.toolchain.refresh());
  }
}

class ToolchainLifecycle implements OnApplicationBootstrap, OnApplicationShutdown {
  constructor(
    @Inject(ToolchainService) private readonly toolchain: ToolchainService,
    @Inject(DAEMON_CONFIG) private readonly config: DaemonConfig,
  ) {}
  onApplicationBootstrap(): void {
    if (this.config.probeToolsAtStart !== false) this.toolchain.start();
  }
  onApplicationShutdown(): void {
    this.toolchain.stop();
  }
}

/** Host tools and the features they enable (ADR-0015, 10-toolchain). */
@Module({
  providers: [
    {
      provide: ToolchainService,
      inject: [DAEMON_CONFIG],
      useFactory: (config: DaemonConfig) => new ToolchainService({ dataDir: config.dataDir }),
    },
    ToolchainLifecycle,
  ],
  controllers: [ToolchainController],
  exports: [ToolchainService],
})
export class ToolchainModule {}
