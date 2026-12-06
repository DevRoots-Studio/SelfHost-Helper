/**
 * Driver-agnostic build/run plan produced by detectors (02-domain-model, 09-detection-pipeline).
 * Plans travel over the API (review/edit screen) and are frozen into deployments, so they are
 * validated with these schemas everywhere.
 */
import { z } from "zod";

/** One command, always as an argument array, never a shell string (06-security). */
export const StepSchema = z.object({
  command: z.string().min(1).max(500),
  args: z.array(z.string().max(4000)).max(200),
  /** Relative to the service's source root. */
  cwd: z.string().max(500).optional(),
  /** Set only when the plan genuinely needs a shell and the user approved it. */
  shell: z.boolean().optional(),
});
export type Step = z.infer<typeof StepSchema>;

export const PlanRuntimeSchema = z.object({
  name: z.string().min(1).max(40),
  version: z.string().min(1).max(40),
  source: z.enum(["managed", "system", "image"]),
  /** The app doesn't ask for a version: any supported LTS will do when `version` can't be had. */
  flexible: z.boolean().optional(),
});
export type PlanRuntime = z.infer<typeof PlanRuntimeSchema>;

export const PlanPortSchema = z.object({
  name: z.string().min(1).max(40),
  /** Port inside the container, or the port the app listens on natively by default. */
  target: z.number().int().min(1).max(65535).optional(),
  protocol: z.enum(["http", "tcp"]),
});
export type PlanPort = z.infer<typeof PlanPortSchema>;

export const EnvKeySchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "Use letters, digits and underscores");

export const PlanEnvVarSchema = z.object({
  key: EnvKeySchema,
  required: z.boolean(),
  default: z.string().max(10_000).optional(),
  secret: z.boolean(),
  description: z.string().max(1000).optional(),
});
export type PlanEnvVar = z.infer<typeof PlanEnvVarSchema>;

const Interval = z.number().int().min(1000).max(3_600_000);
const Timeout = z.number().int().min(100).max(300_000);

export const HealthCheckSpecSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("http"),
    path: z.string().startsWith("/").max(500),
    port: z.string(),
    intervalMs: Interval,
    timeoutMs: Timeout,
  }),
  z.object({ type: z.literal("tcp"), port: z.string(), intervalMs: Interval, timeoutMs: Timeout }),
  z.object({ type: z.literal("process"), intervalMs: Interval }),
  z.object({
    type: z.literal("command"),
    step: StepSchema,
    intervalMs: Interval,
    timeoutMs: Timeout,
  }),
]);
export type HealthCheckSpec = z.infer<typeof HealthCheckSpecSchema>;

/** A relative path inside the source tree: no absolute paths, no `..` escapes. */
export const RelativePathSchema = z
  .string()
  .max(500)
  .refine(
    (p) => !/^([A-Za-z]:|[\\/])/.test(p) && !p.split(/[\\/]/).includes(".."),
    "Must be a folder inside the project",
  );

export const PlanSchema = z.object({
  /** Detector id that produced the plan, e.g. "node"; "custom" when written by hand. */
  detector: z.string().min(1).max(40),
  /** 0..1 */
  confidence: z.number().min(0).max(1),
  runtime: PlanRuntimeSchema.optional(),
  packageManager: z.string().max(60).optional(),
  install: z.array(StepSchema).max(20),
  build: z.array(StepSchema).max(20),
  /** Absent when the service is only static files (`staticOutput`), served without an app process. */
  start: StepSchema.optional(),
  /** Relative to the source root. */
  workdir: RelativePathSchema,
  ports: z.array(PlanPortSchema).max(10),
  env: z.array(PlanEnvVarSchema).max(200),
  healthCheck: HealthCheckSpecSchema.optional(),
  /** Static files to serve (relative to the source root, after the build), e.g. "dist" (ADR-0025). */
  staticOutput: RelativePathSchema.optional(),
  /** Plain-language explanation lines shown to the user. */
  notes: z.array(z.string().max(1000)).max(50),
  /**
   * How long the app may take to start answering on its port before the deployment counts as
   * failed; 60 when unset. Game servers that generate a world on first start need more.
   */
  startTimeoutSeconds: z.number().int().min(10).max(1800).optional(),
  /**
   * Run a ready-made image instead of building one (databases, ADR-0053; Docker only). Its data
   * lives in a Docker volume of its own, mounted at `dataPath`.
   */
  image: z
    .object({
      /** With an exact tag, e.g. "postgres:17.7-alpine". */
      name: z
        .string()
        .min(3)
        .max(200)
        .regex(/^[\w./-]+:[\w.-]+$/),
      /** Where it listens inside the container; published on the service's port. */
      port: z.number().int().min(1).max(65535),
      dataPath: z.string().startsWith("/").max(300).optional(),
      /** Its command's arguments, after the image's entry point (settings as ${KEY}). */
      args: z.array(z.string().max(500)).max(30).optional(),
    })
    .optional(),
});
export type Plan = z.infer<typeof PlanSchema>;
