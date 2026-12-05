import { z } from "zod";
import { base } from "../meta.js";

/**
 * How long apps' logs are kept (ADR-0028): per app, applied in the background. Whichever limit
 * is reached first deletes the oldest logs; the newest segment is always kept.
 */
export const LogRetentionSchema = z.object({
  maxAgeDays: z.number().int().min(1).max(3650),
  maxSizeMb: z.number().int().min(16).max(1_048_576),
});
export type LogRetention = z.infer<typeof LogRetentionSchema>;

export const DEFAULT_LOG_RETENTION: LogRetention = { maxAgeDays: 7, maxSizeMb: 512 };

const access = {
  access: { kind: "permission", permissions: ["MANAGE_WORKSPACE"], scope: "workspace" },
} as const;

export const logsContract = {
  retention: base
    .meta(access)
    .route({ method: "GET", path: "/logs/retention" })
    .output(LogRetentionSchema),
  /** Applies at the next sweep (within minutes), which also removes what is already too old. */
  setRetention: base
    .meta(access)
    .route({ method: "PUT", path: "/logs/retention" })
    .input(LogRetentionSchema)
    .output(LogRetentionSchema),
};
