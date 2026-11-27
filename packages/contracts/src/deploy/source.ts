/** Where a service's code comes from (02-domain-model "Source"). Git and images come later. */
import { z } from "zod";

export const ServiceSourceSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("localPath"),
    /** Absolute folder on the daemon host. */
    path: z.string().min(1).max(1000),
  }),
]);
export type ServiceSource = z.infer<typeof ServiceSourceSchema>;
