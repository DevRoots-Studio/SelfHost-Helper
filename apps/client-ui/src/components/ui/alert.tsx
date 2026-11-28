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
}: {
  tone?: keyof typeof tones;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const { icon: Icon, className: toneClass } = tones[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm",
        toneClass,
        className,
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {title && <div className="font-medium text-foreground">{title}</div>}
        {children && <div className="text-muted-foreground">{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
