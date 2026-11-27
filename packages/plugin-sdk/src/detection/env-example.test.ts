import { describe, expect, it } from "vitest";
import { parseEnvExample } from "./env-example.js";

describe("parseEnvExample", () => {
  it("turns an example file into described, typed settings", () => {
    const vars = parseEnvExample(
      [
        "# Where the app listens",
        "PORT=3000",
        "",
        "# Postgres connection string",
        "DATABASE_URL=",
        "export LOG_LEVEL='info' # verbosity",
        "SESSION_SECRET=changeme",
        "STRIPE_API_KEY=sk_test_123",
        'GREETING="hello # not a comment"',
        "FEATURE_FLAG",
        "not a valid line",
        "PORT=4000",
      ].join("\n"),
    );
    expect(vars).toEqual([
      { key: "PORT", required: false, secret: false, default: "4000" },
      {
        key: "DATABASE_URL",
        required: true,
        secret: false,
        description: "Postgres connection string",
      },
      { key: "LOG_LEVEL", required: false, secret: false, default: "info" },
      { key: "SESSION_SECRET", required: true, secret: true },
      // A real-looking value for a secret is still never used as a default.
      { key: "STRIPE_API_KEY", required: true, secret: true },
      { key: "GREETING", required: false, secret: false, default: "hello # not a comment" },
      { key: "FEATURE_FLAG", required: true, secret: false },
    ]);
  });
});
