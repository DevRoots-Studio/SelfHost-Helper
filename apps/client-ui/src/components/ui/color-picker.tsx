import { BanIcon, CheckIcon } from "lucide-react";
import type { ComponentType } from "react";
import { cn } from "../../lib/cn";
import { PALETTE } from "../../lib/palette";
import { Tooltip } from "./tooltip";

const swatch =
  "relative flex size-7 touch:size-10 cursor-pointer items-center justify-center rounded-full outline-none transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

/** Pick a palette color (or none). */
export function ColorPicker({
  value,
  onChange,
  allowNone = true,
  colors = PALETTE,
}: {
  value: string | null;
  onChange(value: string | null): void;
  allowNone?: boolean;
  colors?: readonly { key: string; label: string; value: string }[];
}) {
  return (
    <div role="radiogroup" aria-label="Color" className="flex flex-wrap gap-1.5">
      {allowNone && (
        <Tooltip content="No color">
          <button
            type="button"
            role="radio"
            aria-checked={value === null}
            aria-label="No color"
            onClick={() => onChange(null)}
            className={cn(
              swatch,
              "border border-input bg-muted text-muted-foreground",
              value === null && "ring-2 ring-foreground/70 ring-offset-2 ring-offset-background",
            )}
          >
            <BanIcon className="size-3.5" />
          </button>
        </Tooltip>
      )}
      {colors.map((c) => (
        <Tooltip key={c.key} content={c.label}>
          <button
            type="button"
            role="radio"
            aria-checked={value === c.key}
            aria-label={c.label}
            onClick={() => onChange(c.key)}
            className={cn(
              swatch,
              value === c.key && "ring-2 ring-foreground/70 ring-offset-2 ring-offset-background",
            )}
            style={{ backgroundColor: c.value }}
          >
            {value === c.key && <CheckIcon className="size-3.5 text-white drop-shadow" />}
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

/** Pick an icon from a set, shown in the chosen color. */
export function IconPicker({
  value,
  onChange,
  icons,
  color,
}: {
  value: string | null;
  onChange(value: string): void;
  icons: readonly { key: string; label: string; icon: ComponentType<{ className?: string }> }[];
  color: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Icon"
      className="grid grid-cols-[repeat(auto-fill,2.25rem)] gap-1"
    >
      {icons.map(({ key, label, icon: Icon }) => (
        <Tooltip key={key} content={label}>
          <button
            type="button"
            role="radio"
            aria-checked={value === key}
            aria-label={label}
            onClick={() => onChange(key)}
            className={cn(
              "flex size-9 cursor-pointer items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
              value === key && "bg-accent ring-1 ring-input",
            )}
            style={value === key ? { color } : undefined}
          >
            <Icon className="size-4.5" />
          </button>
        </Tooltip>
      ))}
    </div>
  );
}
