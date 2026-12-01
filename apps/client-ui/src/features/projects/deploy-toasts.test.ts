import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { kind: string; title?: unknown; opts?: Record<string, unknown> }[] = [];
vi.mock("sonner", () => {
  const record = (kind: string) => (title?: unknown, opts?: Record<string, unknown>) => {
    calls.push({ kind, title, opts: typeof title === "string" ? opts : undefined });
    return "id";
  };
  return {
    toast: Object.assign(record("message"), {
      loading: record("loading"),
      success: record("success"),
      error: record("error"),
      dismiss: (id: unknown) => calls.push({ kind: "dismiss", title: id }),
    }),
  };
});

const { deploymentChanged, deployRequestFailed, watchDeploy, watchedDeployment } =
  await import("./deploy-toasts");

const ctx = () => ({ name: "hello-app", open: () => {}, showOutput: () => {} });
const event = (deploymentId: string, state: string, error: string | null = null) => ({
  serviceId: "svc",
  deploymentId,
  state: state as never,
  error,
});

describe("deploy toasts", () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it("follows the deployment a restart started, not the one it stops", () => {
    watchDeploy("svc", "hello-app", true);
    watchedDeployment("svc", "new");
    deploymentChanged(event("old", "stopping"), ctx);
    deploymentChanged(event("old", "superseded"), ctx);
    deploymentChanged(event("new", "building"), ctx);
    deploymentChanged(event("new", "running"), ctx);
    expect(calls.map((c) => `${c.kind}:${String(c.title)}`)).toEqual([
      "loading:Restarting hello-app…",
      "loading:Building hello-app…",
      "success:hello-app is running",
    ]);
    expect(calls.at(-1)!.opts).toMatchObject({
      id: "deploy:svc",
      action: { label: "Open" },
      duration: 4500,
    });
  });

  it("takes the first live deployment when its id isn't known yet", () => {
    watchDeploy("svc", "hello-app", false);
    deploymentChanged(event("old", "stopped"), ctx);
    deploymentChanged(event("new", "starting"), ctx);
    deploymentChanged(event("new", "running"), ctx);
    expect(calls.map((c) => c.kind)).toEqual(["loading", "loading", "success"]);
  });

  it("says a failure, with the reason and a way to the output, until dismissed", () => {
    watchDeploy("svc", "hello-app", false);
    watchedDeployment("svc", "d1");
    deploymentChanged(event("d1", "failed", "npm start exited with code 1"), ctx);
    const last = calls.at(-1)!;
    expect(last.kind).toBe("error");
    expect(last.title).toBe("hello-app couldn't start");
    expect(last.opts).toMatchObject({
      description: "npm start exited with code 1",
      duration: Infinity,
      action: { label: "Show output" },
    });
  });

  it("says a crash nobody here started", () => {
    deploymentChanged(event("d9", "crashed"), ctx);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ kind: "error", title: "hello-app stopped unexpectedly" });
  });

  it("stays quiet about deployments nobody here is watching that go well", () => {
    deploymentChanged(event("d9", "building"), ctx);
    deploymentChanged(event("d9", "running"), ctx);
    expect(calls).toHaveLength(0);
  });

  it("clears an earlier error's button and stay-forever on the next try", () => {
    deploymentChanged(event("d1", "failed", "boom"), ctx);
    watchDeploy("svc", "hello-app", true);
    deploymentChanged(event("d2", "starting"), ctx);
    const step = calls.at(-1)!;
    expect(step.title).toBe("Restarting hello-app…");
    expect(step.opts).toMatchObject({ action: undefined, closeButton: false, duration: Infinity });
    deploymentChanged(event("d2", "running"), ctx);
    expect(calls.at(-1)!.opts).toMatchObject({ duration: 4500, closeButton: false });
  });

  it("turns the loading toast into the error when the request itself fails", () => {
    watchDeploy("svc", "hello-app", false);
    deployRequestFailed("svc", "hello-app", "The engine isn't reachable");
    expect(calls.at(-1)).toMatchObject({ kind: "error", title: "Couldn't start hello-app" });
    deploymentChanged(event("late", "running"), ctx);
    expect(calls.at(-1)!.kind).toBe("error"); // no longer watching
  });
});
