import { describe, expect, it } from "vitest";
import { PLAIN_STYLE, stripAnsi } from "../core/format.js";
import { renderFrame } from "./render.js";
import { createInitialTuiState } from "./state.js";

describe("TUI renderer", () => {
  it("renders sidebar, overview, logs, and help modal cleanly", () => {
    const state = createInitialTuiState("This computer", [], null);
    state.hello = {
      product: "selfhost-helper",
      daemonVersion: "1.2.0",
      apiVersion: { major: 1, minor: 0 },
      minApiMajor: 1,
      platform: { os: "linux", arch: "x64" },
      capabilities: [],
    };
    state.projects = [
      {
        id: "p1",
        name: "My Blog",
        slug: "my-blog",
        description: "Personal site",
        color: null,
        icon: null,
        categoryId: null,
        createdAt: 1,
        updatedAt: 1,
        services: [
          {
            id: "s1",
            projectId: "p1",
            name: "app",
            kind: "web",
            driver: "native",
            source: { type: "localPath", path: "/srv/blog" },
            plan: null,
            restartPolicy: "on-failure",
            autoStart: true,
            limits: { cpus: null, memoryMb: null },
            port: 41001,
            url: "http://127.0.0.1:41001",
            status: "running",
            latestDeployment: null,
          },
        ],
      },
    ];
    state.detail = {
      serviceId: "s1",
      deployments: [],
      stats: {
        running: true,
        pid: 4242,
        startedAt: Date.now() - 30_000,
        restarts: 0,
        processes: 1,
        cpu: 3.4,
        memory: 32 * 1024 * 1024,
        history: [
          { t: 1, cpu: 2, memory: 30_000_000 },
          { t: 2, cpu: 3.4, memory: 32_000_000 },
        ],
        intervalMs: 2000,
        host: { cores: 4, memory: 8 * 1024 ** 3, freeMemory: 4 * 1024 ** 3 },
      },
      logs: [{ ts: 1000, stream: "stdout", text: "Server ready" }],
      logCursor: "c1",
      env: [{ key: "SECRET", value: "topsecret", secret: true }],
      gitStatus: null,
      gitLog: null,
      tunnel: null,
      domains: null,
      terminalSessions: [],
      terminalLines: [],
    };

    const overview = stripAnsi(renderFrame(state, 100, 26, PLAIN_STYLE));
    expect(overview).toContain("SelfHost Helper");
    expect(overview).toContain("My Blog");
    expect(overview).toContain("http://127.0.0.1:41001");
    expect(overview).toContain("3.4%");

    state.tab = "logs";
    const logs = stripAnsi(renderFrame(state, 100, 26, PLAIN_STYLE));
    expect(logs).toContain("Server ready");

    state.tab = "env";
    const envMasked = stripAnsi(renderFrame(state, 100, 26, PLAIN_STYLE));
    expect(envMasked).toContain("••••••••");
    expect(envMasked).not.toContain("topsecret");

    state.modal = { kind: "help" };
    const help = stripAnsi(renderFrame(state, 100, 26, PLAIN_STYLE));
    expect(help).toContain("Keyboard Shortcuts");
  });
});
