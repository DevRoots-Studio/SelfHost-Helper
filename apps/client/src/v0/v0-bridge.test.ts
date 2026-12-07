import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { V0Bridge } from "./v0-bridge.js";
import { V0ImportStore } from "./v0-import-state.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-v0-bridge-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const TOKEN = `eyJ${"t".repeat(40)}`;

function bridge(calls: unknown[] = []) {
  fs.writeFileSync(
    path.join(dir, "data.json"),
    JSON.stringify({
      projects: JSON.stringify({
        "1": {
          id: 1,
          uuid: "u1",
          name: "blog",
          path: "/blog",
          tunnelMode: "token",
          encryptedTunnelToken: TOKEN,
          autoStartTunnel: true,
        },
      }),
      categories: JSON.stringify({ "1": { id: 1, name: "Sites" } }),
    }),
  );
  return new V0Bridge({
    dir,
    store: new V0ImportStore(path.join(dir, "v0-import.json")),
    decrypt: async () => {
      throw new Error("not needed");
    },
    call: async (connectionId, procedure, input) => {
      calls.push({ connectionId, procedure, input });
      return {};
    },
  });
}

it("shows v0's apps without their tunnel token, and backs v0's data up", async () => {
  const data = await bridge().read();
  expect(JSON.stringify(data)).not.toContain(TOKEN);
  expect(data).toMatchObject({
    state: "found",
    groups: [{ id: "1", name: "Sites", imported: null }],
    apps: [{ uuid: "u1", tunnel: { hasToken: true }, imported: null }],
    dismissed: false,
  });
  expect(fs.existsSync(path.join(dir, "data.v0-backup.json"))).toBe(true);
});

it("remembers what was imported and that the offer was dismissed", async () => {
  const b = bridge();
  b.recordApp({ uuid: "u1", connectionId: "c", projectId: "p" });
  b.recordGroup({ id: "1", connectionId: "c", categoryId: "g" });
  b.dismiss();
  expect(await b.read()).toMatchObject({
    groups: [{ imported: { connectionId: "c", categoryId: "g" } }],
    apps: [{ imported: { connectionId: "c", projectId: "p" } }],
    dismissed: true,
  });
});

it("starts the named tunnel on the engine with v0's token", async () => {
  const calls: unknown[] = [];
  await bridge(calls).startTunnel({ uuid: "u1", connectionId: "c", serviceId: "s" });
  expect(calls).toEqual([
    {
      connectionId: "c",
      procedure: ["tunnels", "start"],
      input: { id: "s", kind: "token", token: TOKEN, autoStart: true },
    },
  ]);
  await expect(
    bridge().startTunnel({ uuid: "nope", connectionId: "c", serviceId: "s" }),
  ).rejects.toThrow(/no tunnel token/);
});
