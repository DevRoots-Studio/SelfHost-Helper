// Shared flat ESLint config for the whole monorepo.
import js from "@eslint/js";
import tseslint from "typescript-eslint";

/** Packages the client side (renderer, Electron shell, CLI) must never import (ADR-0005, 01-repository-layout). */
const DAEMON_ONLY = [
  "@selfhost/db",
  "@selfhost/daemon",
  "@selfhost/plugin-*",
  "@selfhost/supervisor*",
];

export default [
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.turbo/**",
      "**/routeTree.gen.ts",
      "electron/**",
      "docs/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/consistent-type-imports": "off",
    },
  },
  // Dependency boundaries: clients talk to daemons only through contracts/client-sdk.
  {
    files: ["apps/client/**", "apps/client-ui/**", "apps/cli/**", "packages/client-sdk/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: DAEMON_ONLY, message: "Client code must not import daemon-side packages." },
          ],
        },
      ],
    },
  },
  // Pure packages: no I/O.
  {
    files: ["packages/contracts/**", "packages/domain/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["node:*", "fs", "path", "child_process", "os"],
              message: "contracts/domain must stay I/O-free.",
            },
          ],
        },
      ],
    },
  },
];
