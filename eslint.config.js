import config from "@selfhost/config/eslint";

export default [
  ...config,
  // Installer staging and output (apps/client/electron-builder.yml).
  { ignores: ["apps/client/stage/**", "apps/client/release/**"] },
  // The Android project: Java, and copies of what is built elsewhere.
  { ignores: ["apps/mobile/android/**"] },
  {
    // Dev tooling run with plain Node (see scripts/walkthroughs/README.md).
    files: ["scripts/**/*.mjs", "apps/*/scripts/**/*.mjs"],
    languageOptions: {
      globals: {
        process: "readonly",
        console: "readonly",
        Buffer: "readonly",
        fetch: "readonly",
        WebSocket: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        setInterval: "readonly",
        clearInterval: "readonly",
      },
    },
  },
];
