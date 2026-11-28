import { useAtomValue } from "@effect/atom-react";
import { ArrowDownIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Alert, Button } from "../../../components/ui";
import { errorMessage } from "../../../lib/errors";
import { useRemote } from "../../../lib/state/remote";
import { logTailAtom, projectAtom } from "../atoms";

const STREAM = {
  stdout: "text-neutral-200",
  stderr: "text-red-400",
  system: "text-indigo-300",
} as const;

const time = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** Live logs, following the bottom unless the user scrolled up to read. */
export function LogsTab({ connectionId, projectId }: { connectionId: string; projectId: string }) {
  const project = useRemote(projectAtom(`${connectionId}:${projectId}`));
  const service = project?.services[0];
  if (!service) return null;
  return <LogView connectionId={connectionId} serviceId={service.id} />;
}

function LogView({ connectionId, serviceId }: { connectionId: string; serviceId: string }) {
  const { lines, error } = useAtomValue(logTailAtom(`${connectionId}:${serviceId}`));
  const box = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);

  useLayoutEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines, follow]);

  const jumpToEnd = () => {
    setFollow(true);
    box.current?.scrollTo({ top: box.current.scrollHeight });
  };

  return (
    <div className="flex flex-col gap-3">
      {error !== null && <Alert tone="error">{errorMessage(error)}</Alert>}
      <div className="relative overflow-hidden rounded-xl border border-border bg-neutral-950 shadow-xs/5 dark:bg-card">
        <div
          ref={box}
          role="log"
          aria-live="polite"
          onScroll={(e) => {
            const el = e.currentTarget;
            setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 32);
          }}
          className="h-[calc(100vh-17rem)] min-h-64 overflow-auto p-3 font-mono text-xs leading-5"
        >
          {lines.length === 0 ? (
            <p className="text-neutral-500">No output yet.</p>
          ) : (
            lines.map((line, i) => (
              <div
                key={i}
                className={`flex gap-3 whitespace-pre-wrap break-all [content-visibility:auto] ${STREAM[line.stream]}`}
              >
                <span className="shrink-0 text-neutral-600 select-none tabular-nums">
                  {time.format(line.ts)}
                </span>
                <span>{line.text}</span>
              </div>
            ))
          )}
        </div>
        {!follow && (
          <Button
            size="sm"
            variant="secondary"
            className="absolute right-4 bottom-4 shadow-md"
            onClick={jumpToEnd}
          >
            <ArrowDownIcon />
            Latest
          </Button>
        )}
      </div>
    </div>
  );
}
