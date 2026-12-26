import { CheckIcon, CopyIcon, ExternalLinkIcon } from "lucide-react";
import { Fragment, useState } from "react";
import { Button, Tooltip } from "../../../../../components/ui";
import { cn } from "../../../../../lib/cn";

/** Longer than this, an address is set smaller so it takes fewer lines. */
const LONG = 24;

/** One address: open it, copy it, and what's wrong or under way when it doesn't simply work. */
export function Address({ url, note, open }: { url: string; note?: string; open: boolean }) {
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const shown = url.replace(/^https?:\/\//, "");
  // A long name wraps before its domain, "a-b-c" then ".trycloudflare.com".
  const parts = shown.split(/(?=\.[^.]+\.[^.]+$)/).map((part, i) => (
    <Fragment key={i}>
      <wbr />
      {part}
    </Fragment>
  ));
  const size = shown.length > LONG ? "text-sm" : "text-base";
  const copy = () => {
    const say = (result: "yes" | "failed") => {
      setCopied(result);
      setTimeout(() => setCopied(null), 2000);
    };
    navigator.clipboard.writeText(url).then(
      () => say("yes"),
      () => say("failed"),
    );
  };
  return (
    <div className="flex min-w-0 items-start gap-1">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {open ? (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className={cn(
              "rounded-sm font-mono leading-6 wrap-break-word outline-none hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring",
              size,
            )}
          >
            {parts}
          </a>
        ) : (
          <span className={cn("font-mono leading-6 wrap-break-word text-muted-foreground", size)}>
            {parts}
          </span>
        )}
        <span role="status" className="text-xs text-muted-foreground empty:hidden">
          {copied === "yes"
            ? "Address copied"
            : copied === "failed"
              ? "Couldn't copy it. Select the address instead."
              : note}
        </span>
      </div>
      <div className="-mt-0.5 flex shrink-0 items-center">
        <Tooltip content="Copy address">
          <Button variant="ghost-muted" size="icon-sm" aria-label={`Copy ${shown}`} onClick={copy}>
            {copied === "yes" ? <CheckIcon /> : <CopyIcon />}
          </Button>
        </Tooltip>
        {open && (
          <Tooltip content="Open in the browser">
            <Button
              variant="ghost-muted"
              size="icon-sm"
              aria-label={`Open ${shown}`}
              render={<a href={url} target="_blank" rel="noreferrer" />}
            >
              <ExternalLinkIcon />
            </Button>
          </Tooltip>
        )}
      </div>
    </div>
  );
}
