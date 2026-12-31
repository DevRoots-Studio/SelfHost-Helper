import type { Project } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import { matchApps } from "./app-list";

const app = (name: string, path: string) =>
  ({ name, services: [{ source: { path } }] }) as unknown as Project;
const apps = [app("Flower shop", "/srv/shop"), app("Order bot", "/srv/bots/orders")];
const names = (query: string) => matchApps(apps, query).map((p) => p.name);

describe("matchApps", () => {
  it("finds apps by every word, in their name or folder", () => {
    expect(names("SHOP")).toEqual(["Flower shop"]);
    expect(names("bots order")).toEqual(["Order bot"]);
    expect(names("shop bot")).toEqual([]);
  });

  it("keeps them all without a query", () => {
    expect(matchApps(apps, "  ")).toBe(apps);
  });
});
