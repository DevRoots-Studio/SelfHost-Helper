// Builds the big, animated page (apps/landing) for /show and puts it in this site's output, so one
// Vercel project serves both.
import { execSync } from "node:child_process";
import { cpSync, existsSync, rmSync } from "node:fs";
import { URL, fileURLToPath } from "node:url";

const show = fileURLToPath(new URL("../../landing/", import.meta.url));
const out = fileURLToPath(new URL("../dist/client/show", import.meta.url));

execSync("pnpm run build", {
  cwd: show,
  stdio: "inherit",
  env: { ...process.env, SITE_BASE: "/show/" },
});
if (!existsSync(`${show}dist/client/index.html`)) throw new Error("apps/landing built no page");
rmSync(out, { recursive: true, force: true });
cpSync(`${show}dist/client`, out, { recursive: true });
