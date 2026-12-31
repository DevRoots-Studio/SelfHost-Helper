// Runs the Gradle wrapper the way each system wants it. `pnpm --filter @selfhost/mobile android`
// builds a debug APK; pass Gradle tasks to do something else (`... android assembleRelease`).
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const android = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "android");
const tasks = process.argv.length > 2 ? process.argv.slice(2) : ["assembleDebug"];
const windows = process.platform === "win32";
const { status } = spawnSync(windows ? "gradlew.bat" : "./gradlew", tasks, {
  cwd: android,
  stdio: "inherit",
  shell: windows,
});
process.exit(status ?? 1);
