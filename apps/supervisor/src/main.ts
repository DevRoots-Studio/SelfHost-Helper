#!/usr/bin/env node
import { createRequire } from "node:module";
import os from "node:os";
import { supervisorPipePath } from "@selfhost/supervisor-protocol";
import { startSupervisorServer } from "./server/server.js";

const require = createRequire(import.meta.url);
const { version } = require("../package.json") as { version: string };

const pipePath =
  process.env.SELFHOST_SUPERVISOR_PIPE ??
  supervisorPipePath({
    platform: process.platform,
    username: os.userInfo().username,
    runtimeDir: process.env.XDG_RUNTIME_DIR ?? os.tmpdir(),
  });

startSupervisorServer(pipePath, version).then(
  (server) => {
    console.log(`selfhost-supervisor ${version} listening on ${pipePath}`);
    // Being stopped on purpose (service stop, uninstall) takes the apps down gracefully too.
    const shutdown = () => void server.close({ stopApps: true }).then(() => process.exit(0));
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  },
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);
