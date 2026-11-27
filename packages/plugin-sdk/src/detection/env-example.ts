import type { PlanEnvVar } from "@selfhost/domain";

/** Files apps use to document their settings, in order of preference. */
export const ENV_EXAMPLE_FILES = [".env.example", ".env.sample", ".env.template", "example.env"];

const KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SECRET_HINT = /(SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE|API_?KEY|_KEY$|CREDENTIAL|DSN)/i;
/** Placeholders people leave in examples; they are not real defaults. */
const PLACEHOLDER = /^(changeme|change_me|your[-_ ].*|xxx+|<.*>|\.\.\.|todo|replace[-_ ]?me)$/i;

/**
 * Parse a `.env.example`-style file into the settings the app needs (09-detection-pipeline).
 * A comment directly above a key becomes its description; a key without a usable value is
 * required; names that look like credentials are secret (and never get a default).
 */
export function parseEnvExample(text: string): PlanEnvVar[] {
  const vars = new Map<string, PlanEnvVar>();
  let comment: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      comment = [];
      continue;
    }
    if (line.startsWith("#")) {
      comment.push(line.replace(/^#+\s?/, ""));
      continue;
    }
    const assignment = line.replace(/^export\s+/, "");
    const eq = assignment.indexOf("=");
    const key = (eq === -1 ? assignment : assignment.slice(0, eq)).trim();
    if (!KEY.test(key)) {
      comment = [];
      continue;
    }
    const value = eq === -1 ? "" : parseValue(assignment.slice(eq + 1).trim());
    const secret = SECRET_HINT.test(key);
    const usable = value !== "" && !PLACEHOLDER.test(value);
    // Secrets never get a default, so the user must always provide them.
    const envVar: PlanEnvVar = { key, required: secret || !usable, secret };
    if (usable && !secret) envVar.default = value;
    if (comment.length) envVar.description = comment.join(" ");
    vars.set(key, envVar);
    comment = [];
  }
  return [...vars.values()];
}

/** A quoted value ends at its closing quote; an unquoted one at an inline ` #` comment. */
function parseValue(raw: string): string {
  const quoted = /^(["'])(.*?)\1(\s+#.*)?$/.exec(raw);
  if (quoted) return quoted[2] ?? "";
  const hash = raw.search(/\s#/);
  return hash === -1 ? raw : raw.slice(0, hash).trim();
}
