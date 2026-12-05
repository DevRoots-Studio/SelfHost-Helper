import { RUNTIME_CHOICES } from "@selfhost/contracts";
import { baseImage, generateDockerfile } from "@selfhost/driver-docker";
import { describe, expect, it } from "vitest";
import { runtimeProviders } from "./providers.js";

// What a person can pick when they set an app up by hand must work on both drivers.
describe("runtime choices", () => {
  const providers = runtimeProviders("/nonexistent");

  it.each(RUNTIME_CHOICES.map((c) => [c.name, c] as const))(
    "%s runs natively and in Docker",
    (name, choice) => {
      expect(providers[name], `no native provider for ${name}`).toBeDefined();
      const runtime = { name, version: choice.defaultVersion, source: "managed" as const };
      expect(() => baseImage(runtime)).not.toThrow();
    },
  );

  it("covers every runtime the engine has", () => {
    expect(RUNTIME_CHOICES.map((c) => c.name).sort()).toEqual(Object.keys(providers).sort());
  });

  it("builds a Docker image for a hand-written plan with no runtime", () => {
    const { dockerfile } = generateDockerfile({
      detector: "custom",
      confidence: 1,
      install: [],
      build: [],
      start: { command: "./bedrock_server", args: [] },
      workdir: ".",
      ports: [{ name: "game", protocol: "tcp", target: 19132 }],
      env: [],
      notes: [],
    });
    expect(dockerfile).toContain("FROM debian:stable-slim");
  });
});
