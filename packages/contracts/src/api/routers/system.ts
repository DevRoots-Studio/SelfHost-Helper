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
};
