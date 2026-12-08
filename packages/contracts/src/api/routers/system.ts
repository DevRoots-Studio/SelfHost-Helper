import { z } from "zod";
import { base } from "../meta.js";

const ApiVersionSchema = z.object({
  major: z.number().int().min(0),
  minor: z.number().int().min(0),
});

export const HelloOutputSchema = z.object({
  product: z.literal("selfhost-helper"),
  daemonVersion: z.string(),
  apiVersion: ApiVersionSchema,
  /** Oldest API major the daemon still serves. */
  minApiMajor: z.number().int().min(0),
  platform: z.object({ os: z.string(), arch: z.string() }),
  /** Feature flags the client uses to hide unsupported UI. */
  capabilities: z.array(z.string()),
});
export type HelloOutput = z.infer<typeof HelloOutputSchema>;

export const systemContract = {
  /** Compatibility handshake. Public: called before pairing to show what the client is talking to. */
  hello: base
    .meta({ access: { kind: "public" } })
    .route({ method: "GET", path: "/system/hello" })
    .output(HelloOutputSchema),

  /**
   * Ask the engine to stop, over the local pipe only. The app does this after it updated, to
   * start the engine it ships instead (ADR-0058). Apps keep running under the supervisor
   * (ADR-0013). Answers first, then stops; the engine exits with code 0, so login agents don't
   * start it again.
   */
  shutdown: base
    .meta({ access: { kind: "local" } })
    .route({ method: "POST", path: "/system/shutdown" })
    .output(z.object({ stopping: z.literal(true) })),
};
