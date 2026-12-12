/**
 * SQLite's native addon for the single-file engine. Running from source there's none to pass:
 * better-sqlite3 finds its own. scripts/compile.mjs replaces this file in its build copy with a
 * direct `require` of this OS's `better_sqlite3.node`, which is how Bun embeds an addon; left to
 * better-sqlite3, the executable would look for it in the build machine's node_modules.
 */
const addon: object | undefined = undefined;
export default addon;
