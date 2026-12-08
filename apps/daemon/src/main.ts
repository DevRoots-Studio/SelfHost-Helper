import { Logger } from "@nestjs/common";
import { createDaemonApp, listen } from "./core/bootstrap.js";
import { loadDaemonConfig } from "./core/config.js";
import { EngineAlreadyRunningError } from "./core/instance-lock.js";

async function main(): Promise<void> {
  const config = loadDaemonConfig();
  const app = await createDaemonApp(config);
  const where = await listen(app, config.listen);
  new Logger("Daemon").log(`SelfHost Helper daemon listening on ${where}`);
}

main().catch((error: unknown) => {
  if (error instanceof EngineAlreadyRunningError) {
    // The engine that's wanted is running: nothing failed (ADR-0055).
    console.log(error.message);
    process.exit(0);
  }
  console.error(error);
  process.exit(1);
});
