import { codeWorkspace } from "@app/features/projects/project/code/code-workspace";
import { domainsAtom } from "@app/features/projects/project/domains-panel";
import {
  gitBranchesAtom,
  gitDiffAtom,
  gitStatusAtom,
} from "@app/features/projects/project/git/git-atoms";
import {
  deploymentsAtom,
  folderAtom,
  logTailAtom,
  statsAtom,
  terminalAtom,
  tunnelAtom,
} from "@app/features/projects/atoms";
import type { Deployment, FileEntry, LogLine, TerminalLine } from "@selfhost/contracts";
import { WORKSPACE, apps, makeStats, offTunnel } from "../mock/data";
import { NOW } from "../mock/environment";
import { answered, holds, type Seed } from "../ui/app-stage";
import { workspaceSeeds } from "../ui/seeds";

const SERVICE = "shop-web";
const KEY = `${WORKSPACE}:${SERVICE}` as const;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const REQUESTS = [
  "GET / 200 in 12ms",
  "GET /products 200 in 31ms",
  "GET /products/7 200 in 18ms",
  "POST /cart 200 in 24ms",
  "GET /checkout 200 in 29ms",
  "GET /products/12 200 in 16ms",
  "GET /about 200 in 9ms",
];

const logs: LogLine[] = [
  { ts: NOW - 52_000, stream: "system", text: "Started (pid 48213)" },
  { ts: NOW - 51_000, stream: "stdout", text: "> shop@1.4.0 start" },
  { ts: NOW - 51_000, stream: "stdout", text: "> node server.js" },
  { ts: NOW - 50_000, stream: "stdout", text: "Listening on http://localhost:3000" },
  ...Array.from({ length: 9 }, (_, i) => ({
    ts: NOW - 48_000 + i * 2000,
    stream: "stdout" as const,
    text: REQUESTS[i % REQUESTS.length]!,
  })),
  ...Array.from({ length: 5 }, (_, i) => ({
    ts: NOW - 14_000 + i * 2400,
    stream: "stdout" as const,
    text: REQUESTS[(i + 3) % REQUESTS.length]!,
  })),
];

const command = (seq: number, stream: TerminalLine["stream"], text: string): TerminalLine => ({
  seq,
  sessionId: "s1",
  stream,
  text,
  ts: NOW - 28_000 + seq * 500,
});

const terminal = {
  sessions: [
    {
      id: "s1",
      serviceId: SERVICE,
      command: "pnpm test",
      state: "exited",
      exitCode: 0,
      startedByUserId: "sam",
      startedAt: NOW - 28_000,
      finishedAt: NOW - 24_000,
    },
  ],
  lines: [
    command(1, "stdin", "pnpm test"),
    command(2, "stdout", "✓ cart adds an item (4ms)"),
    command(3, "stdout", "✓ cart removes an item (2ms)"),
    command(4, "stdout", "✓ checkout totals the order (6ms)"),
    command(5, "stdout", "24 passed"),
  ],
  error: null,
} as const;

const run = (
  number: number,
  ago: number,
  took: number,
  state: Deployment["state"],
  trigger: Deployment["trigger"],
  commit: string,
  subject: string,
): Deployment => ({
  id: `shop-d${number}`,
  serviceId: SERVICE,
  number,
  trigger,
  revision: { commit, subject } as Deployment["revision"],
  state,
  error: null,
  createdAt: NOW - ago,
  startedAt: NOW - ago,
  finishedAt: state === "running" ? null : NOW - ago + took * 1000,
});

const deployments: Deployment[] = [
  run(18, 4 * MINUTE, 0, "running", "git", "a41f9c2", "Add gift wrapping to the cart"),
  run(17, 5 * HOUR, 52, "superseded", "git", "7be03d1", "Show stock on product pages"),
  run(16, DAY, 8, "superseded", "manual", "7be03d1", "Show stock on product pages"),
  run(15, 2 * DAY, 64, "superseded", "git", "c09d5ea", "Faster product search"),
  run(14, 3 * DAY, 9, "superseded", "schedule", "15f2ab8", "New photos on the home page"),
  run(13, 5 * DAY, 71, "superseded", "git", "15f2ab8", "New photos on the home page"),
  run(12, 8 * DAY, 58, "stopped", "manual", "e3377b0", "Send order emails"),
];

const CART = `import { db } from "./db.js";

/** Everything in one shopper's cart. */
export async function getCart(id) {
  const cart = await db.carts.find(id);
  return cart ?? { id, items: [], giftWrap: false };
}

export async function addItem(id, product, count = 1) {
  const cart = await getCart(id);
  const line = cart.items.find((item) => item.id === product.id);
  if (line) line.count += count;
  else cart.items.push({ ...product, count });
  return db.carts.save(cart);
}

export function total(cart) {
  const items = cart.items.reduce(
    (sum, item) => sum + item.price * item.count,
    0,
  );
  return cart.giftWrap ? items + 4 : items;
}
`;

const DIFF = `diff --git a/src/cart.js b/src/cart.js
index 7be03d1..a41f9c2 100644
--- a/src/cart.js
+++ b/src/cart.js
@@ -3,7 +3,7 @@
 /** Everything in one shopper's cart. */
 export async function getCart(id) {
   const cart = await db.carts.find(id);
-  return cart ?? { id, items: [] };
+  return cart ?? { id, items: [], giftWrap: false };
 }
 
 export async function addItem(id, product, count = 1) {
@@ -16,8 +16,9 @@
 export function total(cart) {
-  return cart.items.reduce(
+  const items = cart.items.reduce(
     (sum, item) => sum + item.price * item.count,
     0,
   );
+  return cart.giftWrap ? items + 4 : items;
 }
`;

const entry = (path: string, kind: FileEntry["kind"] = "file"): FileEntry => ({
  name: path.split("/").at(-1)!,
  path,
  kind,
  size: 1200,
  modifiedAt: NOW - DAY,
});

const folder = (path: string, entries: FileEntry[]) =>
  answered(folderAtom(`${KEY}:${path}`), { path, entries });

const changed = (path: string, unstaged: "modified" | "added", staged = false) => ({
  path,
  staged: staged ? unstaged : null,
  unstaged: staged ? null : unstaged,
  conflicted: false,
});

/** The editor keeps its open files outside React, so they're opened here. */
function openFiles() {
  const ws = codeWorkspace(SERVICE);
  if (ws.files.length > 0) return;
  ws.reveal("src/cart.js");
  for (const path of ["server.js", "src/cart.js"]) {
    ws.open(path);
    ws.update(path, { loading: false, readOnly: false, saved: CART, modifiedAt: NOW - DAY });
  }
}
openFiles();

/** Everything any screen of the Shop app shows. */
export const seeds: Seed[] = [
  ...workspaceSeeds(apps),
  answered(
    statsAtom(KEY),
    makeStats({ tick: 8, uptimeMs: 2 * DAY + 3 * HOUR, restarts: 0, live: true }),
  ),
  answered(deploymentsAtom(KEY), deployments),
  holds(logTailAtom(KEY), { lines: logs, error: null }),
  holds(terminalAtom(KEY), terminal),
  answered(tunnelAtom(KEY), {
    ...offTunnel,
    configured: true,
    kind: "quick",
    state: "online",
    publicUrl: "https://sunny-maple-shop.trycloudflare.com",
  }),
  answered(domainsAtom(KEY), []),
  folder("", [
    entry("public", "directory"),
    entry("src", "directory"),
    entry("test", "directory"),
    entry(".env"),
    entry("package.json"),
    entry("README.md"),
    entry("server.js"),
  ]),
  folder("src", [
    entry("src/pages", "directory"),
    entry("src/cart.js"),
    entry("src/checkout.js"),
    entry("src/db.js"),
    entry("src/products.js"),
  ]),
  answered(gitStatusAtom(KEY), {
    available: true,
    repo: true,
    appPath: "",
    branch: "main",
    head: "7be03d1",
    upstream: "origin/main",
    ahead: 1,
    behind: 0,
    files: [
      changed("src/cart.js", "modified"),
      changed("src/checkout.js", "modified"),
      changed("public/gift.svg", "added", true),
    ],
    operation: null,
    identity: { name: "Sam", email: "sam@example.com" },
    remotes: [{ name: "origin", url: "https://github.com/sam/shop.git" }],
  }),
  answered(gitBranchesAtom(KEY), {
    current: "main",
    local: [{ name: "main", upstream: "origin/main", ahead: 1, behind: 0, at: NOW - HOUR }],
    remote: ["origin/main"],
  }),
  answered(gitDiffAtom(`${KEY}:work:src/cart.js`), {
    path: "src/cart.js",
    diff: DIFF,
    binary: false,
    truncated: false,
  }),
];
