import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { contract } from "@selfhost/contracts";
import { EventBus } from "../../core/events/event-bus.js";
import { requireCaller } from "../../gateway/context.js";
import { AuthService } from "../auth/auth.service.js";
import { streamEvents } from "./event-stream.js";

const BEARER = /^Bearer\s+(\S+)$/i;

@Controller()
export class EventsController {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  @Implement(contract.events.stream)
  stream() {
    const { bus, auth } = this;
    return implement(contract.events.stream).handler(async function* ({ context, signal }) {
      const caller = requireCaller(context);
      const token = context.authorization?.match(BEARER)?.[1] ?? "";
      yield* streamEvents({
        bus,
        viewer: caller,
        ...(signal && { signal }),
        // The token's expiry ends the stream; permission changes apply within a recheck.
        recheck: async () => {
          const principal = auth.authenticate(token);
          if (!principal || principal.userId !== caller.userId) return undefined;
          const { isOwner, permissions } = await auth.permissionsOf(principal);
          return { workspaceId: principal.workspaceId, isOwner, permissions };
        },
      });
    });
  }
}
