import { Logger, Module } from "@nestjs/common";
import type { Store } from "@selfhost/db";
import { EventBus } from "../../core/events/event-bus.js";
import { DAEMON_CONFIG, type DaemonConfig } from "../../core/config.js";
import { STORE } from "../../database/database.module.js";
import { AuthController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";

@Module({
  providers: [
    {
      provide: AuthService,
      inject: [STORE, DAEMON_CONFIG, EventBus],
      useFactory: async (store: Store, config: DaemonConfig, events: EventBus) => {
        const logger = new Logger("Auth");
        const auth = new AuthService(store, {
          dataDir: config.dataDir,
          log: (message) => logger.log(message),
          events,
        });
        await auth.init();
        return auth;
      },
    },
  ],
  controllers: [AuthController],
  exports: [AuthService],
})
export class AuthModule {}
