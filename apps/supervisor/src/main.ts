#!/usr/bin/env node
import { createRequire } from "node:module";
import { runSupervisor } from "./run.js";

const { version } = createRequire(import.meta.url)("../package.json") as { version: string };
runSupervisor(version);
