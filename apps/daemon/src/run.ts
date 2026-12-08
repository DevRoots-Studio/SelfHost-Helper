import { Logger } from "@nestjs/common";
import { createDaemonApp, listen } from "./core/bootstrap.js";
import { loadDaemonConfig, type DaemonConfig } from "./core/config.js";
import { EngineAlreadyRunningError } from "./core/instance-lock.js";
import { ShutdownRequests } from "./core/shutdown-requests.js";

/**
 * Run the engine until it's asked to stop: `node dist/main.js` (main.ts), or the single-file
 * engine (`selfhost`), which passes its version and how to run itself.
 */
export function runDaemon(build: Pick<DaemonConfig, "version" | "selfLaunch"> = {}): void {
  start(build).catch((error: unknown) => {
    if (error instanceof EngineAlreadyRunningError) {
      // The engine that's wanted is running: nothing failed (ADR-0055).
      console.log(error.message);
      process.exit(0);
    }
    console.error(error);
    process.exit(1);
  });
}

async function start(build: Pick<DaemonConfig, "version" | "selfLaunch">): Promise<void> {
  const config: DaemonConfig = { ...loadDaemonConfig(), ...build };
  const app = await createDaemonApp(config);
  const where = await listen(app, config.listen);
  const log = new Logger("Daemon");
  log.log(`SelfHost Helper daemon listening on ${where}`);
  // Asked to stop (ADR-0058): close cleanly, and exit 0 so login agents don't start it again.
  app.get(ShutdownRequests).onRequest(() => {
    log.log("Stopping: asked to over the local pipe");
    app.close().then(
      () => process.exit(0),
      (error: unknown) => {
        console.error(error);
        process.exit(1);
      },
    );
  });
}

/** The engine's settings from the environment (its data folder, pipes), for the installer. */
export { loadDaemonConfig } from "./core/config.js";
