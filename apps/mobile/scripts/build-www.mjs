// Lays out what the app shows, in dist/www: the built interface (apps/client-ui) with the shell
// (src/main.ts) loaded before it, under the same content security policy as the desktop app.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { buildCsp, inlineScriptHashes } from "@selfhost/client-sdk/node";

const mobile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ui = path.resolve(mobile, "..", "client-ui", "dist", "client");
const www = path.join(mobile, "dist", "www");

fs.rmSync(www, { recursive: true, force: true });
fs.cpSync(ui, www, { recursive: true });

await build({
  entryPoints: [path.join(mobile, "src", "main.ts")],
  outfile: path.join(www, "shell.js"),
  bundle: true,
  minify: true,
  format: "iife",
  platform: "browser",
  target: "chrome111",
  legalComments: "none",
});

const page = path.join(www, "_shell.html");
const html = fs.readFileSync(page, "utf8");
const csp = buildCsp(inlineScriptHashes(html), { meta: true });
const withShell = html.replace(
  /<head>/,
  () =>
    `<head><meta http-equiv="Content-Security-Policy" content="${csp}"><script src="/shell.js"></script>`,
);
if (withShell === html) throw new Error("The interface has no <head> to put the shell in");
fs.writeFileSync(path.join(www, "index.html"), withShell);
fs.rmSync(page);
console.log(`Laid out ${path.relative(process.cwd(), www)}`);
