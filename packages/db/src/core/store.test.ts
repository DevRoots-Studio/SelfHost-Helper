import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { uuidv7 } from "./ids.js";
import { createStore, type Store } from "./store.js";
import { TEST_DIALECTS } from "../testing/dialects.js";

describe.each(TEST_DIALECTS)("store (%s)", (_name, open) => {
  let store: Store;
  beforeEach(async () => {
    store = createStore(await open());
  });
  afterEach(() => store.close());

  const workspace = (name: string) => ({ id: uuidv7(), name, createdAt: Date.now() });

  it("round-trips rows, including JSON columns", async () => {
    const ws = { ...workspace("Home"), settings: { theme: "dark" } };
    await store.run((db) => db.insert(store.t.workspaces).values(ws));
    const [row] = await store.run((db) =>
      db.select().from(store.t.workspaces).where(eq(store.t.workspaces.id, ws.id)),
    );
    expect(row).toMatchObject({ name: "Home", settings: { theme: "dark" }, ownerUserId: null });
  });

  it("commits a transaction", async () => {
    const ws = workspace("Committed");
    await store.tx((db) => db.insert(store.t.workspaces).values(ws));
    const rows = await store.run((db) => db.select().from(store.t.workspaces));
    expect(rows.map((r) => r.name)).toEqual(["Committed"]);
  });

  it("rolls back a failed transaction", async () => {
    await expect(
      store.tx(async (db) => {
        await db.insert(store.t.workspaces).values(workspace("Rolled back"));
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await store.run((db) => db.select().from(store.t.workspaces))).toEqual([]);
  });

  it("keeps concurrent work out of an open transaction", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let entered!: () => void;
    const inTx = new Promise<void>((r) => (entered = r));
    const failing = store.tx(async (db) => {
      await db.insert(store.t.workspaces).values(workspace("In tx"));
      entered();
      await gate;
      throw new Error("abort");
    });
    await inTx; // the transaction is open now
    // `.then` starts the (lazy) query immediately, while the transaction is still open.
    const outside = store
      .run((db) => db.insert(store.t.workspaces).values(workspace("Outside")))
      .then(() => undefined);
    await new Promise((r) => setTimeout(r, 20));
    release();
    await expect(failing).rejects.toThrow("abort");
    await outside;
    const rows = await store.run((db) => db.select().from(store.t.workspaces));
    expect(rows.map((r) => r.name)).toEqual(["Outside"]);
  });

  it("supports conditional updates with returning", async () => {
    const ws = { ...workspace("Claim"), setupCodeHash: "h1" };
    await store.run((db) => db.insert(store.t.workspaces).values(ws));
    const claim = () =>
      store.run((db) =>
        db
          .update(store.t.workspaces)
          .set({ ownerUserId: "u1", setupCodeHash: null })
          .where(eq(store.t.workspaces.setupCodeHash, "h1"))
          .returning({ id: store.t.workspaces.id }),
      );
    expect(await claim()).toEqual([{ id: ws.id }]);
    expect(await claim()).toEqual([]);
  });
});
