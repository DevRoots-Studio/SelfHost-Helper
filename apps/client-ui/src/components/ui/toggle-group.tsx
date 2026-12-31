import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup as BaseToggleGroup } from "@base-ui/react/toggle-group";
import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

/** A segmented control for a few exclusive options (theme, view mode…). */
export function SegmentedControl<V extends string>({
  value,
  onValueChange,
  options,
  "aria-label": ariaLabel,
}: {
  value: V;
  onValueChange(value: V): void;
  options: readonly { value: V; label: string; icon?: ReactNode }[];
  "aria-label": string;
}) {
  return (
    <BaseToggleGroup
      aria-label={ariaLabel}
      value={[value]}
      onValueChange={(next) => {
        const v = next[0] as V | undefined;
        if (v !== undefined) onValueChange(v);
      }}
      // On a phone it takes the whole width and its options share it; three or more leave out
      // their icons, so the words fit.
      className={cn(
        "inline-flex h-8 max-w-full items-center gap-0.5 rounded-lg border border-border bg-muted p-0.5 touch:h-11 touch:overflow-x-auto touch:rounded-xl touch:p-1 phone:flex phone:w-full phone:*:flex-auto phone:*:justify-center phone:*:px-2",
        options.length > 2 && "phone:[&_svg]:hidden",
      )}
    >
      {options.map((o) => (
        <Toggle
          key={o.value}
          value={o.value}
          className="inline-flex h-6.5 shrink-0 cursor-pointer touch:h-full touch:rounded-lg touch:px-3 touch:text-sm items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-pressed:bg-background data-pressed:text-foreground data-pressed:shadow-xs dark:data-pressed:bg-accent [&_svg]:size-3.5"
        >
          {o.icon}
          {o.label}
        </Toggle>
      ))}
    </BaseToggleGroup>
  );
}
