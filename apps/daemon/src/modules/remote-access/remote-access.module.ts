import type { Server as HttpServer } from "node:http";
import { Controller, Inject, Module, type OnApplicationShutdown } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import type { Store } from "@selfhost/db";
import { DAEMON_CONFIG, type DaemonConfig } from "../../core/config.js";
import { STORE } from "../../database/database.module.js";
import { requireCaller } from "../../gateway/context.js";
import { RemoteAccessService } from "./remote-access.service.js";
import { RemoteListener } from "./remote-listener.js";

@Controller()
export class RemoteAccessController {
  constructor(@Inject(RemoteAccessService) private readonly remote: RemoteAccessService) {}

  @Implement(contract.remoteAccess.get)
  get() {
    return implement(contract.remoteAccess.get).handler(({ context }) =>
      this.remote.get(requireCaller(context)),
    );
  }

  @Implement(contract.remoteAccess.update)
  update() {
    return implement(contract.remoteAccess.update).handler(({ context, input }) =>
      this.remote.update(requireCaller(context), input),
    );
  }
}

class RemoteAccessLifecycle implements OnApplicationShutdown {
  constructor(@Inject(RemoteAccessService) private readonly remote: RemoteAccessService) {}
  async onApplicationShutdown(): Promise<void> {
    await this.remote.shutdown();
  }
}

/** Remote access over HTTPS (ADR-0010). Started by `listen()` once the local listener is up. */
@Module({
  providers: [
    {
      provide: RemoteAccessService,
      inject: [STORE, DAEMON_CONFIG, HttpAdapterHost],
      useFactory: (store: Store, config: DaemonConfig, host: HttpAdapterHost) =>
        new RemoteAccessService(
          store,
          config,
          new RemoteListener(() => host.httpAdapter.getHttpServer() as HttpServer),
        ),
    },
    RemoteAccessLifecycle,
  ],
  controllers: [RemoteAccessController],
  exports: [RemoteAccessService],
})
export class RemoteAccessModule {}
