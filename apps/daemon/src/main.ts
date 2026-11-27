import { Logger } from "@nestjs/common";
import { createDaemonApp, listen } from "./bootstrap.js";
import { resolveListenAddress } from "./listen-address.js";

async function main(): Promise<void> {
  const app = await createDaemonApp();
  const where = await listen(app, resolveListenAddress());
  new Logger("Daemon").log(`SelfHost Helper daemon listening on ${where}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
