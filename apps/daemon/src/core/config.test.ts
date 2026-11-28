import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadDaemonConfig, parseRemoteListen } from "./config.js";

const dataDir = path.resolve("test-data");

describe("loadDaemonConfig", () => {
  it("defaults to SQLite inside the data dir and the local pipe", () => {
    const config = loadDaemonConfig({ SELFHOST_DATA_DIR: dataDir });
    expect(config.dataDir).toBe(dataDir);
    expect(config.database).toEqual({ dialect: "sqlite", file: path.join(dataDir, "db.sqlite") });
    expect(config.listen.kind).toBe("pipe");
  });

  it("uses Postgres when a URL is given", () => {
    const url = "postgres://selfhost@db:5432/selfhost";
    expect(
      loadDaemonConfig({ SELFHOST_DATA_DIR: dataDir, SELFHOST_DATABASE_URL: url }).database,
    ).toEqual({
      dialect: "pg",
      url,
    });
  });

  it("rejects non-Postgres database URLs", () => {
    expect(() =>
      loadDaemonConfig({ SELFHOST_DATA_DIR: dataDir, SELFHOST_DATABASE_URL: "mysql://x" }),
    ).toThrow(/postgres/);
  });
});

describe("parseRemoteListen", () => {
  it("accepts a port or host:port", () => {
    expect(parseRemoteListen(undefined)).toBeUndefined();
    expect(parseRemoteListen("7443")).toEqual({ host: "0.0.0.0", port: 7443 });
    expect(parseRemoteListen("100.64.0.5:9000")).toEqual({ host: "100.64.0.5", port: 9000 });
    expect(parseRemoteListen("[::]:7443")).toEqual({ host: "::", port: 7443 });
    expect(() => parseRemoteListen("nope")).toThrow(/SELFHOST_REMOTE_LISTEN/);
    expect(() => parseRemoteListen("70000")).toThrow(/SELFHOST_REMOTE_LISTEN/);
  });
});
