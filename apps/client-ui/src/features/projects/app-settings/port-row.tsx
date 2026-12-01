import type { Service } from "@selfhost/contracts";
import { useEffect, useRef, useState } from "react";
import { Button, Field, Input } from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { refresh } from "../../../lib/state/registry";
import { useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
import { projectsAtom, tunnelAtom } from "../atoms";
import { holdUnsaved } from "./app-settings-state";
import { RestartNotice } from "./restart-notice";
import { Titled, useSavedNote } from "./saved-note";

/** The port the app is given as PORT, and the way to change it (applies on its next start). */
export function PortRow({
  connectionId,
  service,
  editable,
}: {
  connectionId: string;
  service: Service;
  editable: boolean;
}) {
  const tunnel = useRemote(tunnelAtom(`${connectionId}:${service.id}`));
  const saved = useSavedNote();
  const current = String(service.port);
  const [value, setValue] = useState(current);
  const [base, setBase] = useState(current);
  const [done, setDone] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const dirty = value.trim() !== base;
  // A new saved port (ours, or someone else's while nothing is being edited) shows quietly.
  if (current !== base) {
    if (!dirty) setValue(current);
    setBase(current);
  }

  const save = useAction(async (port: number) => {
    await (await daemon(connectionId)).services.update({ id: service.id, port });
    refresh(projectsAtom(connectionId));
    setDone(true);
    saved.show("port");
    return true;
  });
  const submit = async (): Promise<boolean> => {
    const port = Number(value.trim());
    if (!/^\d+$/.test(value.trim()) || port < 1024 || port > 65535) {
      setProblem("Enter a port between 1024 and 65535.");
      input.current?.focus();
      return false;
    }
    setProblem(null);
    return (await save.run(port)) === true;
  };
  const submitRef = useRef(submit);
  submitRef.current = submit;
  useEffect(() => {
    holdUnsaved(dirty ? { name: "port", save: () => submitRef.current() } : null);
  }, [dirty]);
  useEffect(() => () => holdUnsaved(null), []);

  return (
    <div data-setting="port" className="flex flex-col gap-3 px-4 py-3">
      <Field
        label={<Titled saved={saved.is("port")}>Port</Titled>}
        description="Your app gets this as its PORT setting. Takes effect on its next start."
        error={problem ?? save.error ?? undefined}
      >
        <div className="flex items-start gap-2">
          <Input
            ref={input}
            inputMode="numeric"
            type="number"
            min={1024}
            max={65535}
            className="w-32 font-mono"
            value={value}
            disabled={!editable}
            onChange={(e) => {
              setValue(e.target.value);
              setDone(false);
              setProblem(null);
            }}
          />
          {editable && (
            <Button
              variant="outline"
              size="sm"
              className="h-8"
              disabled={save.pending}
              onClick={() => void submit()}
            >
              {save.pending ? "Saving…" : "Save port"}
            </Button>
          )}
        </div>
      </Field>
      {done && !save.pending && (
        <RestartNotice
          connectionId={connectionId}
          service={service}
          message={{
            running: "Saved. Restart the app to use the new port.",
            stopped: "Saved. The app uses the new port the next time it starts.",
          }}
          onRestart={() => setDone(false)}
        >
          {tunnel.state !== "off" && (
            <span className="text-muted-foreground">
              Restart its tunnel too, so it points at the new port.
            </span>
          )}
        </RestartNotice>
      )}
    </div>
  );
}
