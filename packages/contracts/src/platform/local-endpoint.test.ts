import { describe, expect, it } from "vitest";
import { localDaemonPipePath, pipeSecretFile } from "./local-endpoint.js";

const secret = "0123456789abcdef0123456789abcdef";

describe("localDaemonPipePath", () => {
  it("uses a per-user named pipe on Windows", () => {
    expect(localDaemonPipePath({ platform: "win32", username: "Abo Me", runtimeDir: "" })).toBe(
      "\\\\.\\pipe\\selfhost-daemon-Abo_Me",
    );
  });

  it("ends the Windows pipe with the user's secret, so no other account can guess it", () => {
    expect(
      localDaemonPipePath({ platform: "win32", username: "abo", runtimeDir: "", secret }),
    ).toBe(`\\\\.\\pipe\\selfhost-daemon-abo-${secret}`);
    // Anything but 32 hex characters is ignored rather than put in a pipe name.
    expect(
      localDaemonPipePath({ platform: "win32", username: "abo", runtimeDir: "", secret: "..\\x" }),
    ).toBe("\\\\.\\pipe\\selfhost-daemon-abo");
  });

  it("uses a per-user unix socket elsewhere, without the secret", () => {
    expect(
      localDaemonPipePath({ platform: "linux", username: "abo", runtimeDir: "/run/user/1000/" }),
    ).toBe("/run/user/1000/selfhost-daemon-abo.sock");
    expect(
      localDaemonPipePath({ platform: "darwin", username: "abo", runtimeDir: "/tmp", secret }),
    ).toBe("/tmp/selfhost-daemon-abo.sock");
  });

  it("keeps the secret in the user's local app data", () => {
    expect(
      pipeSecretFile({ env: { LOCALAPPDATA: "C:\\Users\\abo\\AppData\\Local" }, homedir: "" }),
    ).toBe("C:\\Users\\abo\\AppData\\Local\\SelfHost Helper\\pipe-secret");
    expect(pipeSecretFile({ env: {}, homedir: "C:\\Users\\abo" })).toBe(
      "C:\\Users\\abo\\AppData\\Local\\SelfHost Helper\\pipe-secret",
    );
  });
});
