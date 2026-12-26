import { useAtomValue } from "@effect/atom-react";
import type { Service } from "@selfhost/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRightIcon } from "lucide-react";
import { Button, Panel } from "../../../../components/ui";
import { ansiCss, hasAnsi, parseAnsi } from "../../../../lib/ansi";
import { cn } from "../../../../lib/cn";
import { count } from "../../../../lib/count";
import { logTailAtom } from "../../atoms";
import { PANEL } from "./layout";

/** The last lines the app printed, live, with how many were errors; the console is one click. */
export function ConsoleGlance({
  connectionId,
  projectId,
  service,
}: {
  connectionId: string;
  projectId: string;
  service: Service;
}) {
  const { lines } = useAtomValue(logTailAtom(`${connectionId}:${service.id}`));
  const recent = lines.slice(-16);
  const errors = recent.filter((l) => l.stream === "stderr").length;
  const live = service.status === "running";
  const said =
    recent.length === 0
      ? undefined
      : errors > 0
        ? `${live ? "Live · " : ""}${count(errors, "error", "errors")} in the last ${recent.length} lines`
        : live
          ? "Live · the last lines it printed"
          : "The last lines it printed";
  return (
    <Panel
      title={
        <>
          Console <span className="ms-1 text-xs font-normal text-muted-foreground">{said}</span>
        </>
      }
      className={PANEL}
      actions={
        <Button
          variant="ghost"
          size="sm"
          render={
            <Link to="/w/$connectionId/p/$projectId/console" params={{ connectionId, projectId }} />
          }
        >
          Open console
          <ArrowRightIcon />
        </Button>
      }
      bodyClassName="pt-3"
    >
      {recent.length === 0 ? (
        <p className="rounded-lg bg-neutral-950 px-4 py-6 text-sm text-neutral-400">
          Nothing printed yet. The app's output shows up here when it starts.
        </p>
      ) : (
        <div className="overflow-hidden rounded-lg bg-neutral-950">
          <pre className="max-h-96 overflow-auto px-3 py-2.5 font-mono text-(length:--code-font-size) leading-5 text-neutral-200">
            {recent.map((line, i) => (
              <div
                key={`${line.ts}.${i}`}
                className={cn(
                  "flex gap-2 whitespace-pre-wrap",
                  line.stream === "stderr" && "-mx-3 bg-red-500/8 px-3 text-red-400",
                  line.stream === "system" && "text-neutral-500 italic",
                )}
              >
                <span className="shrink-0 text-neutral-600 tabular-nums select-none">
                  {clock.format(line.ts)}
                </span>
                {/* O1: error output is marked by more than its colour. */}
                <span aria-hidden="true" className="w-2 shrink-0 text-center select-none">
                  {line.stream === "stderr" ? "!" : ""}
                </span>
                {line.stream === "stderr" && <span className="sr-only">error output: </span>}
                <span className="min-w-0 break-all">
                  {hasAnsi(line.text)
                    ? parseAnsi(line.text).segments.map((seg, j) => (
                        <span key={j} style={ansiCss(seg.style)}>
                          {seg.text}
                        </span>
                      ))
                    : line.text}
                </span>
              </div>
            ))}
          </pre>
        </div>
      )}
    </Panel>
  );
}

const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
