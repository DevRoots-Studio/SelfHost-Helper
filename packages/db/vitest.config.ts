import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // PGlite (Postgres in WASM) takes seconds to boot cold, more so when CI runs packages in parallel.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
