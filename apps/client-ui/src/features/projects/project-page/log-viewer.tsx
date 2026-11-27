import { useEffect, useRef, useState } from "react";
import { Card, Notice } from "../../../components/ui";
import { errorMessage } from "../../../lib/errors";
import { useLogTail } from "../use-projects";

const STREAM_CLASS = {
  stdout: "",
  stderr: "text-red-400",
  system: "text-indigo-300",
} as const;

/** Live logs, following the bottom unless the user scrolled up to read. */
export function LogViewer({
  connectionId,
  serviceId,
}: {
  connectionId: string;
  serviceId: string;
}) {
  const { lines, error } = useLogTail(connectionId, serviceId);
  const box = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);

  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines, follow]);

  return (
    <Card title="Logs">
      {error !== null && <Notice tone="error">{errorMessage(error)}</Notice>}
      <div
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
        }}
        className="h-80 overflow-auto rounded-md bg-neutral-950 p-3 font-mono text-xs leading-5 text-neutral-200"
      >
        {lines.length === 0 ? (
          <p className="text-neutral-500">No output yet.</p>
        ) : (
          lines.map((line, i) => (
            <div key={i} className={`whitespace-pre-wrap break-all ${STREAM_CLASS[line.stream]}`}>
              <span className="mr-2 text-neutral-600 select-none">
                {new Date(line.ts).toLocaleTimeString()}
              </span>
              {line.text}
            </div>
          ))
        )}
      </div>
    </Card>
  );
}
