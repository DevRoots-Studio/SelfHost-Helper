import type { Server as HttpServer } from "node:http";
import {
  Controller,
  Get,
  Inject,
  Module,
  Req,
  Res,
  type OnApplicationShutdown,
} from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { Implement, implement } from "@orpc/nest";
import {
  API_VERSION,
  classifySubdomainHost,
  contract,
  parseInviteLink,
  type RemoteTunnelState,
} from "@selfhost/contracts";
import { identityQueries, type Store } from "@selfhost/db";
import type { FastifyReply, FastifyRequest } from "fastify";
import { DAEMON_CONFIG, type DaemonConfig } from "../../core/config.js";
import { EventBus } from "../../core/events/event-bus.js";
import { SecretBox } from "../../core/secrets/secret-box.js";
import { engineVersion } from "../../core/version.js";
import { STORE } from "../../database/database.module.js";
import { requireCaller } from "../../gateway/context.js";
import { Cloudflared } from "../workbench/tunnels/cloudflared.js";
import { EngineTunnel } from "./engine-tunnel.js";
import { JOIN_PAGE_HEADERS, renderInvalidJoinPage, renderJoinPage } from "./join-page.js";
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

  @Implement(contract.remoteAccess.subdomains)
  subdomains() {
    return implement(contract.remoteAccess.subdomains).handler(({ context }) =>
      this.remote.subdomainsSummary(requireCaller(context)),
    );
  }

  @Implement(contract.remoteAccess.update)
  update() {
    return implement(contract.remoteAccess.update).handler(({ context, input }) =>
      this.remote.update(requireCaller(context), input),
    );
  }

  @Implement(contract.remoteAccess.startTunnel)
  startTunnel() {
    return implement(contract.remoteAccess.startTunnel).handler(({ context, input }) =>
      this.remote.startTunnel(requireCaller(context), input),
    );
  }

  @Implement(contract.remoteAccess.stopTunnel)
  stopTunnel() {
    return implement(contract.remoteAccess.stopTunnel).handler(({ context }) =>
      this.remote.stopTunnel(requireCaller(context)),
    );
  }

  @Implement(contract.remoteAccess.removeTunnel)
  removeTunnel() {
    return implement(contract.remoteAccess.removeTunnel).handler(({ context }) =>
      this.remote.removeTunnel(requireCaller(context)),
    );
  }

  @Implement(contract.remoteAccess.updateSubdomains)
  updateSubdomains() {
    return implement(contract.remoteAccess.updateSubdomains).handler(({ context, input }) =>
      this.remote.updateSubdomains(requireCaller(context), input),
    );
  }
}

/**
 * Public HTTP surfaces for the `join` and `status` subdomains (ADR-0060).
 * Host-based isolation in `bootstrap.ts` ensures each subdomain only reaches its intended route.
 */
@Controller()
export class SubdomainSurfaceController {
  readonly #version: string;

  constructor(
    @Inject(STORE) private readonly store: Store,
    @Inject(RemoteAccessService) private readonly remote: RemoteAccessService,
    @Inject(DAEMON_CONFIG) config: DaemonConfig,
  ) {
    this.#version = engineVersion(config);
  }

  @Get("health")
  health() {
    return this.#statusBody();
  }

  @Get("join")
  async join(@Req() request: FastifyRequest, @Res() reply: FastifyReply) {
    return this.#sendJoinPage(request, reply);
  }

  @Get("")
  async root(@Req() request: FastifyRequest, @Res() reply: FastifyReply) {
    const role = classifySubdomainHost(request.headers.host, this.remote.activeSubdomains());
    if (role === "status") {
      return reply.status(200).send(this.#statusBody());
    }
    if (role === "join") {
      return this.#sendJoinPage(request, reply);
    }
    return reply.status(404).send({ message: "Not found" });
  }

  #statusBody() {
    return {
      status: "ok" as const,
      product: "selfhost-helper" as const,
      daemonVersion: this.#version,
      apiVersion: { ...API_VERSION },
    };
  }

  async #sendJoinPage(request: FastifyRequest, reply: FastifyReply) {
    const rawUrl = request.url;
    const qsIndex = rawUrl.indexOf("?");
    const query = qsIndex >= 0 ? rawUrl.slice(qsIndex) : "";
    const invite = parseInviteLink(`selfhost://join${query}`);
    for (const [k, v] of Object.entries(JOIN_PAGE_HEADERS)) {
      void reply.header(k, v);
    }
    if (!invite) {
      return reply.status(400).send(renderInvalidJoinPage());
    }
    if (!(await this.remote.isOwnInvite(invite))) {
      return reply.status(400).send(renderInvalidJoinPage("elsewhere"));
    }
    const ws = await this.store.run((db) => identityQueries(this.store.t).getWorkspace(db));
    const workspaceName = ws?.name ?? "SelfHost Helper";
    return reply.status(200).send(renderJoinPage({ workspaceName, invite }));
  }
}

class RemoteAccessLifecycle implements OnApplicationShutdown {
  constructor(@Inject(RemoteAccessService) private readonly remote: RemoteAccessService) {}
  async onApplicationShutdown(): Promise<void> {
    await this.remote.shutdown();
  }
}

/**
 * Remote access over HTTPS and Cloudflare Tunnel (ADR-0010, ADR-0060). Started by `listen()` once
 * the local listener is up.
 */
@Module({
  providers: [
    {
      provide: RemoteAccessService,
      inject: [STORE, DAEMON_CONFIG, HttpAdapterHost, SecretBox, EventBus],
      useFactory: (
        store: Store,
        config: DaemonConfig,
        host: HttpAdapterHost,
        secrets: SecretBox,
        events: EventBus,
      ) => {
        const cloudflared = new Cloudflared({
          dataDir: config.dataDir,
          ...(process.env.SELFHOST_CLOUDFLARED_URL && {
            baseUrl: process.env.SELFHOST_CLOUDFLARED_URL,
          }),
        });
        const sink: { onState?: (state: RemoteTunnelState) => void } = {};
        const tunnel = new EngineTunnel({
          cloudflared,
          secrets,
          onStateChange: (state) => sink.onState?.(state),
        });
        const service = new RemoteAccessService(
          store,
          config,
          new RemoteListener(() => host.httpAdapter.getHttpServer() as HttpServer),
          tunnel,
          secrets,
          events,
        );
        sink.onState = (state) => service.notifyTunnelState(state);
        return service;
      },
    },
    RemoteAccessLifecycle,
  ],
  controllers: [RemoteAccessController, SubdomainSurfaceController],
  exports: [RemoteAccessService],
})
export class RemoteAccessModule {}
