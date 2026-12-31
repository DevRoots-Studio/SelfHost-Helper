import { ArrowLeftIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Button } from "./button";

/**
 * The bar at the top of a phone screen (design: T3 Code on Android): where you are, the way back,
 * and what you can do here.
 */
export function ScreenBar({
  title,
  subtitle,
  icon,
  onBack,
  backLabel = "Back",
  actions,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  onBack?: () => void;
  backLabel?: string;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("flex h-14 shrink-0 items-center gap-1 px-2", className)}>
      {onBack && (
        <Button variant="ghost-muted" size="icon" aria-label={backLabel} onClick={onBack}>
          <ArrowLeftIcon />
        </Button>
      )}
      {icon && <span className="flex shrink-0 px-1">{icon}</span>}
      <div className={cn("flex min-w-0 flex-1 flex-col", onBack || icon ? "px-1" : "px-3")}>
        <div className="truncate text-base leading-6 font-semibold">{title}</div>
        {subtitle && <div className="truncate text-xs text-muted-foreground">{subtitle}</div>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
    </header>
  );
}

/** Rows in one rounded card, with hairlines between them. */
export function CardList({ className, ...props }: ComponentProps<"ul">) {
  return (
    <ul
      className={cn(
        "flex flex-col overflow-hidden rounded-2xl border border-border bg-card *:not-first:border-t *:not-first:border-border/60",
        className,
      )}
      {...props}
    />
  );
}

/** What a row in a `CardList` looks like: tall enough for a thumb, lit while it's pressed. */
export const cardRow =
  "flex min-h-14 w-full min-w-0 items-center gap-3 px-4 py-2.5 text-start text-base text-foreground outline-none transition-colors active:bg-accent focus-visible:bg-accent [&>svg]:size-5 [&>svg]:shrink-0 [&>svg]:text-muted-foreground";
