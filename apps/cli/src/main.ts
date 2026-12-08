#!/usr/bin/env node
import { createRequire } from "node:module";
import { runCli } from "./run.js";

const { version } = createRequire(import.meta.url)("../package.json") as { version: string };
runCli(process.argv.slice(2), version).then(
  (code) => (process.exitCode = code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  },
);
