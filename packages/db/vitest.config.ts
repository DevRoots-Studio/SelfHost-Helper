import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Migrates one Postgres for the whole run; each test starts from its data folder.
    globalSetup: ["./src/testing/pg-global-setup.ts"],
    // PGlite (Postgres in WASM) takes seconds to boot cold, more so when CI runs packages in parallel.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
