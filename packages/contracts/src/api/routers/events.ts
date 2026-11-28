import { eventIterator } from "@orpc/contract";
import { z } from "zod";
import type { DomainEvent } from "../../events/events.js";
import { base } from "../meta.js";

/**
 * Live domain events for clients (ADR-0023, 05-api-and-transport), as server-sent events. Each
 * member only receives what their permissions allow. The stream ends when the access token used
 * to open it expires; the client reconnects with a fresh one.
 */
export const eventsContract = {
  stream: base
    .meta({ access: { kind: "permission", permissions: ["VIEW_WORKSPACE"], scope: "workspace" } })
    .route({ method: "GET", path: "/events" })
    .output(eventIterator(z.custom<DomainEvent>((v) => typeof v === "object" && v !== null))),
};
