import { CircleAlertIcon, CircleCheckIcon, InfoIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

const tones = {
  info: { icon: InfoIcon, className: "border-border bg-muted/60 [&>svg]:text-info" },
  success: {
    icon: CircleCheckIcon,
    className: "border-success/24 bg-success/6 [&>svg]:text-success",
  },
  warning: {
    icon: TriangleAlertIcon,
    className: "border-warning/24 bg-warning/6 [&>svg]:text-warning",
  },
  error: {
    icon: CircleAlertIcon,
    className: "border-destructive/24 bg-destructive/6 [&>svg]:text-destructive",
  },
} as const;

/** An inline message: what happened, in plain language (ADR-0021). */
export function Alert({
  tone = "info",
  title,
  children,
  action,
  className,
  live = true,
}: {
  tone?: keyof typeof tones;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
  /** False when a separate status region already says it (a region mounted with its text isn't read reliably). */
  live?: boolean;
}) {
  const { icon: Icon, className: toneClass } = tones[tone];
  return (
    <div
      role={!live ? undefined : tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm phone:flex-wrap phone:rounded-xl",
        toneClass,
        className,
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" />
      {/* On a phone, an action too wide to sit beside the text goes under it. */}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 phone:basis-3/5">
        {title && <div className="font-medium text-foreground">{title}</div>}
        {children && <div className="text-muted-foreground">{children}</div>}
      </div>
      {action && <div className="shrink-0 phone:ms-auto">{action}</div>}
    </div>
  );
}
