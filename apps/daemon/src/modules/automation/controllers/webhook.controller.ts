import {
  Controller,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  Res,
  type RawBodyRequest,
} from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import { AttemptLimiter } from "../../../gateway/attempt-limiter.js";
import { RemoteAccessService } from "../../remote-access/remote-access.service.js";
import { AutomationService } from "../automation.service.js";

/** Wrong signatures from one address: 10 per 10 minutes, like setup codes. */
const attempts = new AttemptLimiter({ maxFailures: 10, windowMs: 10 * 60_000 });

/**
 * Webhooks from Git hosts (ADR-0034): `POST /hooks/<id>`, outside the API, unauthenticated except
 * for the delivery's signature, which is checked over the exact bytes received.
 */
@Controller("hooks")
export class WebhookController {
  constructor(
    @Inject(AutomationService) private readonly automation: AutomationService,
    @Inject(RemoteAccessService) private readonly remote: RemoteAccessService,
  ) {}

  @Post(":id")
  @HttpCode(200)
  async deliver(
    @Param("id") id: string,
    @Req() request: RawBodyRequest<FastifyRequest>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<{ message: string }> {
    const address = this.remote.addressOf(request) ?? "unknown";
    const wait = attempts.retryAfter(address);
    if (wait !== undefined) {
      void reply.status(429).header("retry-after", String(wait));
      return { message: "Too many wrong signatures from this address. Try again later." };
    }
    const headers: Record<string, string | undefined> = {};
    for (const [name, value] of Object.entries(request.headers)) {
      headers[name.toLowerCase()] = Array.isArray(value) ? value[0] : value;
    }
    const body = request.rawBody ?? Buffer.alloc(0);
    const verdict = await this.automation.deliver(id.slice(0, 64), headers, body);
    switch (verdict.kind) {
      case "unknown":
        void reply.status(404);
        return { message: "No webhook at this address." };
      case "unauthorized":
        attempts.fail(address);
        void reply.status(401);
        return { message: "The signature doesn't match this webhook's secret." };
      case "ping":
        return { message: "Webhook works." };
      case "ignored":
        return { message: `Nothing to do for "${verdict.event}" events; pushes deploy.` };
      case "push":
        void reply.status(202);
        return { message: "Looking for new commits." };
    }
  }
}
