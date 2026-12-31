import type { Service, ServiceLimits, Toolchain } from "@selfhost/contracts";
import { Suspense, useState } from "react";
import { Alert, ConfirmDialog, Select, SettingsRow } from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { refresh } from "../../../lib/state/registry";
import { useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
import { Titled, useSavedNote } from "./saved-note";
import { toolchainAtom } from "../../workspace/atoms";
import { useHost } from "../../workspace/host";
import { projectsAtom, statsAtom } from "../atoms";

type Runtime = "native" | "docker";

/** Why apps can't run in Docker on the daemon's computer, in plain words; null when they can. */
export function dockerProblem(toolchain: Toolchain): string | null {
  const capability = (id: string) => toolchain.capabilities.find((c) => c.id === id);
  const usable = (id: string) => {
    const state = capability(id)?.state;
    return state === "available" || state === "degraded";
  };
  if (!usable("docker")) return "Docker isn't installed on the engine's computer.";
  if (!usable("docker.engine"))
    return capability("docker.engine")?.detail ?? "Docker isn't running.";
  return null;
}

const CPU_OPTIONS = [
  { value: "none", label: "No limit" },
  { value: "0.5", label: "Half a core" },
  { value: "1", label: "1 core" },
  { value: "2", label: "2 cores" },
  { value: "4", label: "4 cores" },
  { value: "8", label: "8 cores" },
] as const;

const MEMORY_OPTIONS = [
  { value: "none", label: "No limit" },
  { value: "256", label: "256 MB" },
  { value: "512", label: "512 MB" },
  { value: "1024", label: "1 GB" },
  { value: "2048", label: "2 GB" },
  { value: "4096", label: "4 GB" },
  { value: "8192", label: "8 GB" },
  { value: "16384", label: "16 GB" },
] as const;

/** A value that isn't one of the presets (set through the API) still shows as itself. */
function withCurrent<V extends string>(
  options: readonly { value: V; label: string }[],
  current: string,
  label: string,
) {
  return options.some((o) => o.value === current)
    ? options
    : [...options, { value: current as V, label }];
}

const RUNNING: readonly Service["status"][] = ["running", "starting", "degraded", "stopping"];

interface RuntimeRowsProps {
  connectionId: string;
  service: Service;
  editable: boolean;
}

/**
 * Where the app runs (this computer or Docker) and, in Docker, its CPU and memory caps. The rows
 * show at their final size at once; only whether Docker works here waits for the engine's tool
 * check, so the rows below never move when it answers.
 */
export function RuntimeRows(props: RuntimeRowsProps) {
  return (
    <Suspense fallback={<RuntimeRowsBody {...props} problem={null} checking />}>
      <CheckedRuntimeRows {...props} />
    </Suspense>
  );
}

function CheckedRuntimeRows(props: RuntimeRowsProps) {
  const toolchain = useRemote(toolchainAtom(props.connectionId));
  return <RuntimeRowsBody {...props} problem={dockerProblem(toolchain)} checking={false} />;
}

function RuntimeRowsBody({
  connectionId,
  service,
  editable,
  problem,
  checking,
}: RuntimeRowsProps & {
  /** Why Docker can't be used here, once known. */
  problem: string | null;
  /** The tool check hasn't answered yet: the choice waits for it. */
  checking: boolean;
}) {
  const { host, Host } = useHost(connectionId);
  const [switchTo, setSwitchTo] = useState<Runtime | null>(null);
  const saved = useSavedNote();
  const save = useAction(
    async (setting: string, patch: { driver?: Runtime; limits?: ServiceLimits }) => {
      await (await daemon(connectionId)).services.update({ id: service.id, ...patch });
      refresh(projectsAtom(connectionId), statsAtom(`${connectionId}:${service.id}`));
      setSwitchTo(null);
      saved.show(setting);
    },
  );
  const runtime: Runtime = service.driver === "docker" ? "docker" : "native";
  const limits = service.limits;
  const cpu = limits.cpus === null ? "none" : String(limits.cpus);
  const memory = limits.memoryMb === null ? "none" : String(limits.memoryMb);

  const choose = (driver: Runtime) => {
    if (driver === runtime) return;
    // Switching stops the app where it runs now: ask first while it's up.
    if (RUNNING.includes(service.status)) setSwitchTo(driver);
    else void save.run("runtime", { driver });
  };

  return (
    <>
      <SettingsRow
        data-setting="runtime"
        title={<Titled saved={saved.is("runtime")}>Runs on</Titled>}
        description={
          runtime === "docker"
            ? "In a Docker container, built from the app's Dockerfile or one made for it."
            : problem && runtime === "native"
              ? `Directly on ${host}. ${problem}`
              : `Directly on ${host}, or in a Docker container with its own CPU and memory limits.`
        }
        control={
          <Select<Runtime>
            aria-label="Runs on"
            value={runtime}
            disabled={!editable || save.pending || checking}
            onValueChange={choose}
            options={[
              { value: "native", label: Host },
              { value: "docker", label: "Docker", disabled: problem !== null },
            ]}
          />
        }
      />
      {runtime === "docker" && problem && (
        <div className="px-4 pb-3">
          <Alert tone="warning">{problem} The app can't be deployed until it's fixed.</Alert>
        </div>
      )}
      {runtime === "docker" && (
        <>
          <SettingsRow
            data-setting="cpu-limit"
            title={<Titled saved={saved.is("cpu")}>CPU limit</Titled>}
            description="The most CPU the app can use. Applies the next time it's deployed."
            control={
              <Select
                aria-label="CPU limit"
                value={cpu}
                disabled={!editable || save.pending}
                onValueChange={(v) =>
                  void save.run("cpu", {
                    limits: { ...limits, cpus: v === "none" ? null : Number(v) },
                  })
                }
                options={withCurrent(CPU_OPTIONS, cpu, `${cpu} cores`)}
              />
            }
          />
          <SettingsRow
            data-setting="memory-limit"
            title={<Titled saved={saved.is("memory")}>Memory limit</Titled>}
            description="Docker stops the app if it uses more. Applies the next time it's deployed."
            control={
              <Select
                aria-label="Memory limit"
                value={memory}
                disabled={!editable || save.pending}
                onValueChange={(v) =>
                  void save.run("memory", {
                    limits: { ...limits, memoryMb: v === "none" ? null : Number(v) },
                  })
                }
                options={withCurrent(MEMORY_OPTIONS, memory, `${memory} MB`)}
              />
            }
          />
        </>
      )}
      {save.error && !switchTo && (
        <div className="px-4 py-3">
          <Alert tone="error">{save.error}</Alert>
        </div>
      )}
      <ConfirmDialog
        open={switchTo !== null}
        onOpenChange={(open) => !open && setSwitchTo(null)}
        title={switchTo === "docker" ? "Run this app in Docker?" : `Run this app on ${host}?`}
        description="The app stops now. Deploy it again to start it in its new place."
        confirmLabel="Stop and switch"
        pending={save.pending}
        error={save.error}
        onConfirm={() => switchTo && void save.run("runtime", { driver: switchTo })}
      />
    </>
  );
}
