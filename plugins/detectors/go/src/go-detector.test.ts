import { memorySnapshot } from "@selfhost/plugin-sdk";
import { describe, expect, it } from "vitest";
import { goDetector } from "./go-detector.js";
import { binaryName, compareGoVersions, minimumGo, parseGoMod } from "./rules/go-mod.js";

const detect = (files: Record<string, string>) => goDetector.detect(memorySnapshot(files));
const tcp = { type: "tcp", port: "web", intervalMs: 10_000, timeoutMs: 3000 };

const GIN_MOD = `module github.com/acme/shop-api/v2 // the API

go 1.22

toolchain go1.23.4

require (
\tgithub.com/gin-gonic/gin v1.10.0
\tgolang.org/x/text v0.21.0 // indirect
)

require "github.com/google/uuid" v1.6.0
`;

describe("go.mod", () => {
  it("reads module, go, toolchain and requires", () => {
    expect(parseGoMod(GIN_MOD)).toEqual({
      module: "github.com/acme/shop-api/v2",
      go: "1.22",
      toolchain: "1.23.4",
      requires: ["github.com/gin-gonic/gin", "golang.org/x/text", "github.com/google/uuid"],
    });
  });

  it("takes the higher of the go and toolchain lines as the minimum", () => {
    expect(minimumGo(parseGoMod(GIN_MOD))).toBe("1.23.4");
    expect(minimumGo(parseGoMod("module x\ngo 1.24.1\ntoolchain go1.24.0\n"))).toBe("1.24.1");
    expect(minimumGo(parseGoMod("module x\n"))).toBeUndefined();
    expect(compareGoVersions("1.22", "1.22.0")).toBe(0);
    expect(compareGoVersions("1.9", "1.22")).toBeLessThan(0);
  });

  it("names binaries like go build does", () => {
    expect(binaryName("github.com/acme/shop-api/v2", ".")).toBe("shop-api");
    expect(binaryName("example.com/tool", ".")).toBe("tool");
    expect(binaryName("example.com/tool", "cmd/server")).toBe("server");
  });
});

describe("go detector", () => {
  it("ignores folders without go.mod", async () => {
    expect(await detect({ "main.go": "package main\n" })).toBeNull();
  });

  it("plans a Gin app in the module root", async () => {
    const detection = await detect({
      "go.mod": GIN_MOD,
      "main.go":
        'package main\n\nimport "github.com/gin-gonic/gin"\n\nfunc main() { r := gin.Default(); r.Run() }\n',
      "handlers.go": "package main\n",
      "main_test.go": "package main\n",
      "internal/db/db.go": "package db\n",
      ".env.example": "PORT=8080\nDATABASE_URL=\n",
    });
    expect(detection).toMatchObject({
      confidence: 0.9,
      specificity: 2,
      warnings: [],
      suggestedName: "shop-api",
    });
    expect(detection?.plan).toEqual({
      detector: "go",
      confidence: 0.9,
      runtime: { name: "go", version: "1.23.4", source: "managed" },
      install: [{ command: "go", args: ["mod", "download"] }],
      build: [{ command: "go", args: ["build", "-o", ".selfhost/bin/", "."] }],
      start: { command: "./.selfhost/bin/shop-api", args: [] },
      workdir: ".",
      ports: [{ name: "web", protocol: "http" }],
      env: [{ key: "DATABASE_URL", required: true, secret: false }],
      healthCheck: tcp,
      notes: detection?.explanation,
    });
    expect(detection?.explanation[0]).toBe("This is a Go app using Gin.");
  });

  it("finds the program under cmd/, preferring the one named after the module", async () => {
    const detection = await detect({
      "go.mod": "module example.com/billing\n\ngo 1.24\n",
      "cmd/migrate/main.go": "package main\n",
      "cmd/billing/main.go": 'package main\nimport "os"\nvar port = os.Getenv("PORT")\n',
      "pkg/money/money.go": "package money\n",
    });
    expect(detection?.plan.build).toEqual([
      { command: "go", args: ["build", "-o", ".selfhost/bin/", "./cmd/billing"] },
    ]);
    expect(detection?.plan.start).toEqual({ command: "./.selfhost/bin/billing", args: [] });
    expect(detection?.confidence).toBe(0.8);
    expect(detection?.warnings).toEqual([
      "There are other programs here too (./cmd/migrate); this runs ./cmd/billing. Change the build command to run another.",
    ]);
  });

  it("asks for the PORT setting when the code doesn't read it, and skips vendored downloads", async () => {
    const detection = await detect({
      "go.mod": "module tiny\n",
      "vendor/modules.txt": "",
      "vendor/x/y.go": "package main\n",
      "server.go":
        'package main\nimport "net/http"\nfunc main() { http.ListenAndServe(":8080", nil) }\n',
    });
    expect(detection?.plan.install).toEqual([]);
    expect(detection?.plan.runtime).toEqual({
      name: "go",
      version: "1",
      source: "managed",
      flexible: true,
    });
    expect(detection?.warnings).toEqual([
      "Make sure the app listens on the port in the PORT setting.",
    ]);
  });

  it("is unsure about a library with no main package", async () => {
    const detection = await detect({
      "go.mod": "module example.com/lib\ngo 1.22\n",
      "lib.go": "package lib\n",
    });
    expect(detection?.confidence).toBe(0.3);
    expect(detection?.plan.start).toBeUndefined();
    expect(detection?.plan.healthCheck).toBeUndefined();
  });
});
