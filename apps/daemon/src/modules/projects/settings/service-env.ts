import type { Plan } from "@selfhost/contracts";
import type { EnvVarRow } from "@selfhost/db";
import type { SecretBox } from "../../../core/secrets/secret-box.js";

/**
 * The environment an app starts with: plan defaults, then the user's settings (secrets
 * decrypted), then what the daemon owns (PORT). Reports required settings that are missing.
 */
export function buildServiceEnv(opts: {
  plan: Plan;
  settings: readonly EnvVarRow[];
  secrets: SecretBox;
  port: number | null;
}): { env: Record<string, string>; missing: string[] } {
  const env: Record<string, string> = {};
  for (const v of opts.plan.env) {
    if (v.default !== undefined) env[v.key] = v.default;
  }
  for (const s of opts.settings) {
    env[s.key] = s.secret ? opts.secrets.decrypt(s.value) : s.value;
  }
  if (opts.port !== null) env.PORT = String(opts.port);
  const missing = opts.plan.env
    .filter((v) => v.required && (env[v.key] === undefined || env[v.key] === ""))
    .map((v) => v.key);
  return { env, missing };
}
