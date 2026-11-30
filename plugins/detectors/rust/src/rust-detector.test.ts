import { memorySnapshot } from "@selfhost/plugin-sdk";
import { describe, expect, it } from "vitest";
import { binaryOf, resolveToolchain, rustDetector } from "./rust-detector.js";

const detect = (files: Record<string, string>) => rustDetector.detect(memorySnapshot(files));
const tcp = { type: "tcp", port: "web", intervalMs: 10_000, timeoutMs: 3000 };

describe("rust detector", () => {
  it("ignores folders without a Cargo.toml", async () => {
    expect(await detect({ "src/main.rs": "fn main() {}" })).toBeNull();
  });

  it("plans an Axum app: fetch, release build into .selfhost/target, run the binary", async () => {
    const detection = await detect({
      "Cargo.toml":
        '[package]\nname = "todo-api"\nedition = "2021"\n\n[dependencies]\naxum = "0.8"\ntokio = { version = "1", features = ["full"] }\n',
      "Cargo.lock": "# locked",
      "src/main.rs": "fn main() {}",
      ".env.example": "PORT=3000\nDATABASE_URL=\n",
    });
    expect(detection).toMatchObject({
      confidence: 0.9,
      specificity: 2,
      suggestedName: "todo-api",
      warnings: ["Make sure the app listens on the port in the PORT setting."],
    });
    expect(detection?.plan).toEqual({
      detector: "rust",
      confidence: 0.9,
      runtime: { name: "rust", version: "stable", source: "managed", flexible: true },
      packageManager: "cargo",
      install: [{ command: "cargo", args: ["fetch", "--locked"] }],
      build: [
        {
          command: "cargo",
          args: [
            "build",
            "--release",
            "--locked",
            "--target-dir",
            ".selfhost/target",
            "--bin",
            "todo-api",
          ],
        },
      ],
      start: { command: "./.selfhost/target/release/todo-api", args: [] },
      workdir: ".",
      ports: [{ name: "web", protocol: "http" }],
      env: [{ key: "DATABASE_URL", required: true, secret: false }],
      healthCheck: tcp,
      notes: detection?.explanation,
    });
    expect(detection?.explanation[0]).toBe("This is an Axum app.");
  });

  it("reads the toolchain from rust-toolchain.toml or the plain rust-toolchain file", async () => {
    expect(
      await resolveToolchain(
        memorySnapshot({
          "rust-toolchain.toml": '[toolchain]\nchannel = "1.82.0"\ncomponents = ["clippy"]\n',
        }),
      ),
    ).toEqual({ channel: "1.82.0", source: "rust-toolchain.toml" });
    const plain = await detect({
      "Cargo.toml": '[package]\nname = "tool"\n',
      "src/main.rs": "",
      "rust-toolchain": "nightly-2026-01-15\n",
    });
    expect(plain?.plan.runtime).toEqual({
      name: "rust",
      version: "nightly-2026-01-15",
      source: "managed",
    });
    expect(plain?.warnings).toContain(
      "There's no Cargo.lock, so builds may pick newer crate versions.",
    );
    expect(plain?.plan.install).toEqual([{ command: "cargo", args: ["fetch"] }]);
  });

  it("picks the binary cargo run would", () => {
    const files = (...f: string[]) => new Set(f);
    expect(binaryOf({ package: { name: "app" } }, files("src/main.rs"))).toBe("app");
    expect(
      binaryOf(
        { package: { name: "app", "default-run": "server" } },
        files("src/main.rs", "src/bin/server.rs"),
      ),
    ).toBe("server");
    expect(binaryOf({ package: { name: "lib" } }, files("src/bin/worker/main.rs"))).toBe("worker");
    expect(
      binaryOf({ package: { name: "lib" }, bin: [{ name: "a" }, { name: "b" }] }, files()),
    ).toBeUndefined();
    expect(binaryOf({ package: { name: "lib" } }, files("src/lib.rs"))).toBeUndefined();
  });

  it("explains workspaces and Rocket's own port settings", async () => {
    const workspace = await detect({ "Cargo.toml": '[workspace]\nmembers = ["api", "cli"]\n' });
    expect(workspace).toMatchObject({ confidence: 0.3 });
    expect(workspace?.warnings[0]).toMatch(/Cargo workspace/);
    const rocket = await detect({
      "Cargo.toml": '[package]\nname = "site"\n[dependencies]\nrocket = "0.5"\n',
      "Cargo.lock": "",
      "src/main.rs": "",
    });
    expect(rocket?.explanation[0]).toBe("This is a Rocket app.");
    expect(rocket?.warnings).toEqual([
      "Rocket listens on ROCKET_PORT and ROCKET_ADDRESS: set them to match the PORT setting.",
    ]);
  });
});
