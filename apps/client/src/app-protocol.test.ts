import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ net: {}, protocol: {} }));
const { resolveInside } = await import("./app-protocol.js");

describe("resolveInside", () => {
  const root = path.resolve("/srv/ui");

  it("resolves normal asset paths", () => {
    expect(resolveInside(root, "/assets/a.js")).toBe(path.join(root, "assets", "a.js"));
  });

  it("blocks traversal out of the UI root", () => {
    expect(resolveInside(root, "/../secret.txt")).toBe(path.join(root, "secret.txt"));
    expect(resolveInside(root, "/assets/../../../etc/passwd")).toBe(
      path.join(root, "etc", "passwd"),
    );
  });

  it("treats the root itself as inside", () => {
    expect(resolveInside(root, "/")).toBe(root);
  });
});
