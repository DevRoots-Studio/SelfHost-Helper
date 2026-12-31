import type { Service } from "@selfhost/contracts";
import { toast } from "sonner";
import { daemon } from "../../../lib/broker/atoms";
import { failureToastTime } from "../../../lib/device/phone";
import { errorMessage } from "../../../lib/errors";
import { refresh } from "../../../lib/state/registry";
import { useAction } from "../../../lib/state/use-action";
import { deploymentsAtom, isDeploying, projectsAtom } from "../atoms";
import { deployRequestFailed, watchDeploy, watchedDeployment } from "../deploy-toasts";

/** Start, restart and stop an app. The result lands later, maybe elsewhere: a toast says it. */
export function useServiceControl(connectionId: string, service: Service, name: string) {
  const changed = () =>
    refresh(projectsAtom(connectionId), deploymentsAtom(`${connectionId}:${service.id}`));
  const running = service.status === "running";
  const deploy = useAction(async () => {
    watchDeploy(service.id, name, running);
    try {
      const deployment = await (await daemon(connectionId)).services.deploy({ id: service.id });
      watchedDeployment(service.id, deployment.id);
    } catch (error) {
      deployRequestFailed(service.id, name, errorMessage(error));
    }
    changed();
  });
  const stop = useAction(async () => {
    try {
      await (await daemon(connectionId)).services.stop({ id: service.id });
    } catch (error) {
      toast.error(`Couldn't stop ${name}`, {
        description: errorMessage(error),
        duration: failureToastTime(),
        closeButton: true,
      });
    }
    changed();
  });
  return {
    deploy,
    stop,
    running,
    /** It can be stopped: it runs, or is about to. */
    stoppable: running || service.status === "starting",
    /** A start or restart is under way. */
    busy: isDeploying(service.latestDeployment),
  };
}
