import { Module, type DynamicModule } from "@nestjs/common";
import { REQUEST } from "@nestjs/core";
import { ORPCModule } from "@orpc/nest";
import type { FastifyRequest } from "fastify";
import { AuthModule } from "./modules/auth/auth.module.js";
import { AuthService } from "./modules/auth/auth.service.js";
import { DAEMON_CONFIG, type DaemonConfig } from "./core/config.js";
import { CoreModule } from "./core/core.module.js";
import { DatabaseModule } from "./database/database.module.js";
import { accessGate, type GatewayContext } from "./gateway/access.js";
import "./gateway/context.js";
import { ProjectsModule } from "./modules/projects/projects.module.js";
import { SystemModule } from "./modules/system/system.module.js";
import { TeamModule } from "./modules/team/team.module.js";
import { WorkbenchModule } from "./modules/workbench/workbench.module.js";

@Module({})
export class AppModule {
  static forRoot(config: DaemonConfig): DynamicModule {
    const configModule: DynamicModule = {
      module: class DaemonConfigModule {},
      global: true,
      providers: [{ provide: DAEMON_CONFIG, useValue: config }],
      exports: [DAEMON_CONFIG],
    };
    // Only the per-user pipe/socket is "local" (ADR-0010); debug TCP and remote TLS are not.
    const transport = config.listen.kind === "pipe" ? "local" : "network";

    return {
      module: AppModule,
      imports: [
        configModule,
        DatabaseModule,
        CoreModule,
        AuthModule,
        ORPCModule.forRootAsync({
          imports: [AuthModule],
          inject: [REQUEST, AuthService],
          useFactory: (request: FastifyRequest, auth: AuthService) => ({
            context: {
              transport,
              authorization: request.headers.authorization,
            } satisfies GatewayContext,
            interceptors: [accessGate(auth)],
          }),
        }),
        SystemModule,
        TeamModule,
        ProjectsModule,
        WorkbenchModule,
      ],
    };
  }
}
