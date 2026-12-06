import type { Service } from "@selfhost/contracts";
import type { ReactNode } from "react";
import { Alert, Button, SwapLabel } from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { refresh } from "../../../lib/state/registry";
import { useAction } from "../../../lib/state/use-action";
import { useMe } from "../../workspace/use-me";
import { projectsAtom } from "../atoms";

/**
 * W3: after a save that only applies on the next start, say so; when the app is running the
 * notice carries the Restart button.
 */
export function RestartNotice({
  connectionId,
  service,
  message,
  children,
  onRestart,
}: {
  connectionId: string;
  service: Service;
  /** What was saved and what happens next, by whether the app is running. */
  message: { running: string; stopped: string };
  children?: ReactNode;
  onRestart(): void;
}) {
  const { can } = useMe(connectionId);
  const running = service.status === "running" || service.status === "starting";
  const restart = useAction(async () => {
    await (await daemon(connectionId)).services.deploy({ id: service.id });
    refresh(projectsAtom(connectionId));
    onRestart();
  });
  return (
    <>
      <div
        role="status"
        className="flex flex-wrap items-center gap-3 rounded-lg border border-success/24 bg-success/6 px-3 py-2 text-sm"
      >
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span>{running ? message.running : message.stopped}</span>
          {children}
        </div>
        {running && can("SERVICE_DEPLOY") && (
          <Button
            size="sm"
            variant="outline"
            disabled={restart.pending}
            onClick={() => void restart.run()}
          >
            <SwapLabel
              show={restart.pending ? "Restarting…" : "Restart app"}
              all={["Restart app", "Restarting…"]}
            />
          </Button>
        )}
      </div>
      {restart.error && <Alert tone="error">{restart.error}</Alert>}
    </>
  );
}
