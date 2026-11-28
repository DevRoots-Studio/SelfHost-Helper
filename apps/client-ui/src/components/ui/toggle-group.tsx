import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup as BaseToggleGroup } from "@base-ui/react/toggle-group";
import type { ReactNode } from "react";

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
      className="inline-flex h-8 items-center gap-0.5 rounded-lg border border-border bg-muted p-0.5"
    >
      {options.map((o) => (
        <Toggle
          key={o.value}
          value={o.value}
          className="inline-flex h-6.5 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-pressed:bg-background data-pressed:text-foreground data-pressed:shadow-xs dark:data-pressed:bg-accent [&_svg]:size-3.5"
        >
          {o.icon}
          {o.label}
        </Toggle>
      ))}
    </BaseToggleGroup>
  );
}
