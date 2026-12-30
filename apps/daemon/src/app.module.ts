import { Module, type DynamicModule } from "@nestjs/common";
import { REQUEST } from "@nestjs/core";
import { ORPCModule } from "@orpc/nest";
import type { FastifyReply, FastifyRequest } from "fastify";
import { AuthModule } from "./modules/auth/auth.module.js";
import { AutomationModule } from "./modules/automation/automation.module.js";
import { OnboardingModule } from "./modules/onboarding/onboarding.module.js";
import { DomainsModule } from "./modules/domains/domains.module.js";
import { BackupsModule } from "./modules/backups/backups.module.js";
import { AuthService } from "./modules/auth/auth.service.js";
import { DAEMON_CONFIG, type DaemonConfig } from "./core/config.js";
import { CoreModule } from "./core/core.module.js";
import { DatabaseModule } from "./database/database.module.js";
import { accessGate, type GatewayContext } from "./gateway/access.js";
import "./gateway/context.js";
import { EventsModule } from "./modules/events/events.module.js";
import { LogsModule } from "./modules/logs/logs.module.js";
import { RemoteAccessModule } from "./modules/remote-access/remote-access.module.js";
import { RemoteAccessService } from "./modules/remote-access/remote-access.service.js";
import { ToolchainModule } from "./modules/toolchain/toolchain.module.js";
import { ProjectsModule } from "./modules/projects/projects.module.js";
import { SystemModule } from "./modules/system/system.module.js";
import { TeamModule } from "./modules/team/team.module.js";
import { WorkbenchModule } from "./modules/workbench/workbench.module.js";
import { AttemptLimiter } from "./gateway/attempt-limiter.js";

/**
 * oRPC writes responses itself. When a client closes an event stream early, Fastify doesn't count
 * the reply as sent and Nest then tries to send one more; mark it handled once headers went out.
 */
async function markReplySent(options: { response: unknown; next(): unknown }): Promise<unknown> {
  try {
    return await options.next();
  } finally {
    const reply = options.response as Partial<FastifyReply>;
    if (reply.raw?.headersSent && !reply.sent) reply.hijack?.();
  }
}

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
    // Wrong setup or invite codes over the network: 10 per address per 10 minutes.
    const codeAttempts = new AttemptLimiter({ maxFailures: 10, windowMs: 10 * 60_000 });

    return {
      module: AppModule,
      imports: [
        configModule,
        DatabaseModule,
        CoreModule,
        AuthModule,
        ORPCModule.forRootAsync({
          imports: [AuthModule, RemoteAccessModule],
          inject: [REQUEST, AuthService, RemoteAccessService],
          useFactory: (
            request: FastifyRequest,
            auth: AuthService,
            remote: RemoteAccessService,
          ) => ({
            context: {
              // TLS connections come from the remote listener: never local, whatever else listens.
              transport: (request.raw.socket as { encrypted?: boolean } | undefined)?.encrypted
                ? "network"
                : transport,
              authorization: request.headers.authorization,
              address: remote.addressOf(request),
            } satisfies GatewayContext,
            interceptors: [accessGate(auth, codeAttempts)],
            sendResponseInterceptors: [markReplySent],
          }),
        }),
        SystemModule,
        TeamModule,
        ProjectsModule,
        WorkbenchModule,
        AutomationModule,
        OnboardingModule,
        DomainsModule,
        BackupsModule,
        EventsModule,
        RemoteAccessModule,
        LogsModule,
        ToolchainModule,
      ],
    };
  }
}
