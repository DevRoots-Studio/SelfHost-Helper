import type { DeploymentState } from "@selfhost/contracts";
import { toast } from "sonner";
import { failureToastTime } from "../../lib/device/phone";

/**
 * Toasts for an app starting, because the result lands later and often somewhere else: the
 * person clicked Restart, then went to another tab or another app. One toast per app, updated in
 * place as the deployment moves (its id is the app's), so it reads as one thing happening.
 */

interface Watch {
  name: string;
  restart: boolean;
  /** The deployment this click started; unknown until `deploy()` answers or its first event. */
  deploymentId: string | null;
  timer: ReturnType<typeof setTimeout>;
}

const watching = new Map<string, Watch>();
const toastId = (serviceId: string) => `deploy:${serviceId}`;
/** If no event arrives (the live stream is down), don't spin forever. */
const GIVE_UP_MS = 3 * 60_000;

const STEP: Partial<Record<DeploymentState, (watch: Watch) => string>> = {
  queued: (w) => `${w.restart ? "Restarting" : "Starting"} ${w.name}…`,
  preparing: (w) => `Getting ${w.name} ready…`,
  building: (w) => `Building ${w.name}…`,
  starting: (w) => `${w.restart ? "Restarting" : "Starting"} ${w.name}…`,
};

/**
 * Updating a toast in place keeps the options it had, so every update states all of them: a
 * loading step must not keep the last error's "Show output" or its stay-until-dismissed.
 */
const fresh = {
  description: undefined,
  action: undefined,
  closeButton: false,
  duration: 4500,
} as const;

export interface DeployContext {
  name: string;
  /** Open the app in the browser; absent when it doesn't serve a website. */
  open?: () => void;
  /** Go to the app's output. */
  showOutput(): void;
}

/** The person pressed Start or Restart. */
export function watchDeploy(serviceId: string, name: string, restart: boolean) {
  const old = watching.get(serviceId);
  if (old) clearTimeout(old.timer);
  watching.set(serviceId, {
    name,
    restart,
    deploymentId: null,
    timer: setTimeout(() => {
      watching.delete(serviceId);
      toast.dismiss(toastId(serviceId));
    }, GIVE_UP_MS),
  });
  toast.loading(restart ? `Restarting ${name}…` : `Starting ${name}…`, {
    ...fresh,
    id: toastId(serviceId),
    duration: Infinity,
  });
}

/** `deploy()` answered with the deployment it started. */
export function watchedDeployment(serviceId: string, deploymentId: string) {
  const watch = watching.get(serviceId);
  if (watch && watch.deploymentId === null) watch.deploymentId = deploymentId;
}

/** `deploy()` itself failed: nothing started. */
export function deployRequestFailed(serviceId: string, name: string, error: string) {
  const watch = watching.get(serviceId);
  if (watch) clearTimeout(watch.timer);
  watching.delete(serviceId);
  toast.error(`Couldn't start ${name}`, {
    ...fresh,
    id: toastId(serviceId),
    description: error,
    duration: failureToastTime(),
    closeButton: true,
  });
}

/** A deployment moved (from the live event stream). */
export function deploymentChanged(
  event: {
    serviceId: string;
    deploymentId: string;
    state: DeploymentState;
    error: string | null;
  },
  context: () => DeployContext | null,
) {
  const watch = watching.get(event.serviceId);
  // While watching, follow only the deployment this click started (a restart also stops the
  // old one, and that mustn't end the toast).
  const ours =
    watch !== undefined &&
    (watch.deploymentId === event.deploymentId ||
      (watch.deploymentId === null &&
        !["stopping", "stopped", "superseded"].includes(event.state)));
  if (ours && watch.deploymentId === null) watch.deploymentId = event.deploymentId;
  const id = toastId(event.serviceId);
  const finish = () => {
    if (watch && ours) {
      clearTimeout(watch.timer);
      watching.delete(event.serviceId);
    }
  };

  const step = STEP[event.state];
  if (step && ours) {
    toast.loading(step(watch), { ...fresh, id, duration: Infinity });
    return;
  }
  if (event.state === "running" && ours) {
    finish();
    const ctx = context();
    toast.success(`${ctx?.name ?? watch.name} is running`, {
      ...fresh,
      id,
      ...(ctx?.open && { action: { label: "Open", onClick: ctx.open } }),
    });
    return;
  }
  if (event.state === "failed" || event.state === "crashed") {
    // Trouble is said whether or not this window started it: an app that crashed or didn't come
    // back after the computer restarted is worth knowing about wherever you are.
    if (watch && !ours) return; // an older deployment, while a new one is on its way
    finish();
    const ctx = context();
    const name = ctx?.name ?? watch?.name ?? "The app";
    toast.error(
      event.state === "failed" ? `${name} couldn't start` : `${name} stopped unexpectedly`,
      {
        ...fresh,
        id,
        description: event.error ?? "Its output says why.",
        duration: failureToastTime(),
        closeButton: true,
        ...(ctx && { action: { label: "Show output", onClick: ctx.showOutput } }),
      },
    );
    return;
  }
  if ((event.state === "stopped" || event.state === "superseded") && ours) {
    finish();
    toast.dismiss(id);
  }
}
