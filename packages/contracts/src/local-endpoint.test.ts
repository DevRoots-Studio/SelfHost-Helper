import { describe, expect, it } from "vitest";
import { localDaemonPipePath } from "./local-endpoint.js";

describe("localDaemonPipePath", () => {
  it("uses a per-user named pipe on Windows", () => {
    expect(localDaemonPipePath({ platform: "win32", username: "Abo Me", runtimeDir: "" })).toBe(
      "\\\\.\\pipe\\selfhost-daemon-Abo_Me",
    );
  });

  it("uses a per-user unix socket elsewhere", () => {
    expect(
      localDaemonPipePath({ platform: "linux", username: "abo", runtimeDir: "/run/user/1000/" }),
    ).toBe("/run/user/1000/selfhost-daemon-abo.sock");
  });
});
