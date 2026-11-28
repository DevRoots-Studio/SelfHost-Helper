import { z } from "zod";
import { base } from "../meta.js";

/** How to make a missing or broken capability work (ADR-0015). */
export const FixActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("install-managed"), tool: z.string() }),
  z.object({ kind: z.literal("sign-in"), provider: z.string() }),
  z.object({ kind: z.literal("start-service"), service: z.string() }),
  z.object({ kind: z.literal("configure"), setting: z.string() }),
  z.object({ kind: z.literal("open-docs"), url: z.string() }),
]);
export type FixAction = z.infer<typeof FixActionSchema>;

/** One thing the host can or can't do: a tool, or a state of one (`gh.authenticated`). */
export const CapabilitySchema = z.object({
  /** e.g. `git`, `gh.authenticated`, `docker.engine`, `runtime.node`, `pm.pnpm` */
  id: z.string(),
  label: z.string(),
  state: z.enum(["available", "degraded", "missing", "error"]),
  source: z.enum(["system", "managed"]).optional(),
  path: z.string().optional(),
  version: z.string().optional(),
  /** Plain-words reason or extra facts ("signed in as ada", "Docker isn't running"). */
  detail: z.string().optional(),
  fixes: z.array(FixActionSchema),
  checkedAt: z.number(),
});
export type CapabilityInfo = z.infer<typeof CapabilitySchema>;

/** A feature's state from the capabilities it declares — the UI never shows a dead button. */
export const FeatureStatusSchema = z.object({
  id: z.string(),
  label: z.string(),
  state: z.enum(["ready", "degraded", "unavailable"]),
  /** Capabilities that are missing (required ones make it unavailable, optional ones degraded). */
  missing: z.array(z.string()),
  fixes: z.array(FixActionSchema),
});
export type FeatureStatus = z.infer<typeof FeatureStatusSchema>;

export const ToolchainSchema = z.object({
  capabilities: z.array(CapabilitySchema),
  features: z.array(FeatureStatusSchema),
  /** When the last full check finished; null while the first one runs. */
  checkedAt: z.number().nullable(),
});
export type Toolchain = z.infer<typeof ToolchainSchema>;

// Read-only facts about this computer: members who can view the workspace, or this computer's
// user over the local pipe (e.g. `selfhost tools`).
const access = {
  kind: "permission",
  permissions: ["VIEW_WORKSPACE"],
  scope: "workspace",
  allowLocal: true,
} as const;

export const toolchainContract = {
  /** The tools on the daemon's computer and which features they enable (ADR-0015). */
  get: base.meta({ access }).route({ method: "GET", path: "/toolchain" }).output(ToolchainSchema),
  /** Check every tool again ("Check again" after installing something). */
  refresh: base
    .meta({ access })
    .route({ method: "POST", path: "/toolchain/refresh" })
    .output(ToolchainSchema),
};
