import { Popover } from "@base-ui/react/popover";
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { cn } from "../../lib/cn";
import { PALETTE } from "../../lib/palette";
import { hexToHsv, hsvToHex, oklchToHex, parseHex, type Hsv } from "../../lib/theme/color";

const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v));

/** Drag inside an element; reports the pointer position as 0–1 fractions. */
function useDrag(onMove: (x: number, y: number) => void) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (event: PointerEvent) => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    onMove(
      clamp((event.clientX - rect.left) / rect.width),
      clamp((event.clientY - rect.top) / rect.height),
    );
  };
  return {
    ref,
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      move(event);
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) move(event);
    },
  };
}

/** Saturation (x) and brightness (y) for the current hue (design: T3 Code's color picker). */
export function ColorSaturationValuePlane({
  hsv,
  onChange,
  label,
}: {
  hsv: Hsv;
  onChange(next: Hsv): void;
  label: string;
}) {
  const drag = useDrag((x, y) => onChange({ ...hsv, s: x, v: 1 - y }));
  const onKey = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 0.1 : 0.02;
    const moves: Record<string, Partial<Hsv>> = {
      ArrowLeft: { s: clamp(hsv.s - step) },
      ArrowRight: { s: clamp(hsv.s + step) },
      ArrowUp: { v: clamp(hsv.v + step) },
      ArrowDown: { v: clamp(hsv.v - step) },
    };
    const patch = moves[event.key];
    if (!patch) return;
    event.preventDefault();
    onChange({ ...hsv, ...patch });
  };
  return (
    <div
      {...drag}
      role="slider"
      tabIndex={0}
      aria-label={`${label} saturation and brightness`}
      aria-valuetext={`Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
      onKeyDown={onKey}
      className="relative h-36 w-full cursor-crosshair touch-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
      style={{
        backgroundColor: `hsl(${hsv.h} 100% 50%)`,
        backgroundImage:
          "linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent)",
      }}
    >
      <span
        className="pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/30%),0_1px_3px_rgb(0_0_0/40%)]"
        style={{
          left: `${hsv.s * 100}%`,
          top: `${(1 - hsv.v) * 100}%`,
          backgroundColor: hsvToHex(hsv),
        }}
      />
    </div>
  );
}

/** Hue, 0–360. */
export function ColorHueSlider({
  hue,
  onChange,
  label,
}: {
  hue: number;
  onChange(hue: number): void;
  label: string;
}) {
  const drag = useDrag((x) => onChange(x * 360));
  const onKey = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 10 : 1;
    const next =
      event.key === "ArrowLeft" || event.key === "ArrowDown"
        ? hue - step
        : event.key === "ArrowRight" || event.key === "ArrowUp"
          ? hue + step
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? 360
              : null;
    if (next === null) return;
    event.preventDefault();
    onChange(clamp(next, 0, 360));
  };
  return (
    <div
      {...drag}
      role="slider"
      tabIndex={0}
      aria-label={`${label} hue`}
      aria-valuemin={0}
      aria-valuemax={360}
      aria-valuenow={Math.round(hue)}
      onKeyDown={onKey}
      className="relative flex h-6 w-full cursor-pointer touch-none items-center outline-none focus-visible:[&>span:last-child]:ring-2 focus-visible:[&>span:last-child]:ring-ring"
    >
      <span
        className="h-2.5 w-full rounded-full"
        style={{
          background:
            "linear-gradient(to right, #f00 0%, #ff0 17%, #0f0 33%, #0ff 50%, #00f 67%, #f0f 83%, #f00 100%)",
        }}
      />
      <span
        className="pointer-events-none absolute size-4 -translate-x-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/25%),0_1px_3px_rgb(0_0_0/35%)]"
        style={{ left: `${(hue / 360) * 100}%`, backgroundColor: `hsl(${hue} 100% 50%)` }}
      />
    </div>
  );
}

/** A full color picker: plane, hue, hex input and palette presets. */
export function ColorPickerPanel({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange(hex: string): void;
  label: string;
}) {
  // HSV is kept locally so hue survives dragging through grays (where hex loses it).
  const [hsv, setHsv] = useState(() => hexToHsv(value));
  const [text, setText] = useState(value);
  const [synced, setSynced] = useState(value);
  if (value !== synced) {
    setSynced(value);
    if (hsvToHex(hsv) !== value.toLowerCase()) setHsv(hexToHsv(value));
    setText(value);
  }
  const set = (next: Hsv) => {
    setHsv(next);
    const hex = hsvToHex(next);
    setText(hex);
    setSynced(hex);
    onChange(hex);
  };
  const presets = PALETTE.map((p) => {
    const m = /oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/.exec(p.value);
    return {
      key: p.key,
      label: p.label,
      hex: m ? oklchToHex({ l: Number(m[1]), c: Number(m[2]), h: Number(m[3]) }) : "#000000",
    };
  });
  return (
    <div className="flex w-60 flex-col gap-3">
      <ColorSaturationValuePlane hsv={hsv} onChange={set} label={label} />
      <ColorHueSlider hue={hsv.h} onChange={(h) => set({ ...hsv, h })} label={label} />
      <div className="flex items-center gap-2">
        <span
          className="size-8 shrink-0 rounded-md border border-border"
          style={{ backgroundColor: value }}
        />
        <label className="flex h-8 min-w-0 flex-1 items-center rounded-lg border border-input bg-background px-2 font-mono text-sm focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/24">
          <span className="text-muted-foreground">#</span>
          <input
            value={text.replace(/^#/, "")}
            aria-label={`${label} hex value`}
            maxLength={7}
            spellCheck={false}
            onChange={(e) => {
              const raw = e.target.value.trim();
              setText(`#${raw.replace(/^#/, "")}`);
              const rgb = parseHex(raw);
              if (
                rgb &&
                (raw.replace(/^#/, "").length === 6 || raw.replace(/^#/, "").length === 3)
              ) {
                const hex = `#${raw.replace(/^#/, "")}`;
                const normalized = hsvToHex(hexToHsv(hex));
                setHsv(hexToHsv(hex));
                setSynced(normalized);
                onChange(normalized);
              }
            }}
            className="min-w-0 flex-1 bg-transparent uppercase outline-none"
          />
        </label>
      </div>
      <div className="grid grid-cols-7 gap-1.5">
        {presets.map((p) => (
          <button
            key={p.key}
            type="button"
            aria-label={p.label}
            title={p.label}
            onClick={() => set(hexToHsv(p.hex))}
            className="aspect-square rounded-md border border-black/10 outline-none transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring dark:border-white/10"
            style={{ backgroundColor: p.hex }}
          />
        ))}
      </div>
    </div>
  );
}

/** A color swatch that opens the picker in a popover. */
export function ColorField({
  value,
  onChange,
  label,
  className,
}: {
  value: string;
  onChange(hex: string): void;
  label: string;
  className?: string;
}) {
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={`${label}: ${value}`}
        className={cn(
          "inline-flex h-8 items-center gap-2 rounded-lg border border-input bg-background ps-1 pe-2.5 font-mono text-xs uppercase shadow-xs/5 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring dark:bg-input/32",
          className,
        )}
      >
        <span
          className="size-6 rounded-md border border-black/10 dark:border-white/10"
          style={{ backgroundColor: value }}
        />
        {value}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={6} align="start" className="z-[60]">
          <Popover.Popup className="origin-(--transform-origin) rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-[0_16px_40px_-18px_rgb(0_0_0/45%)] outline-none transition-[scale,opacity] duration-150 ease-out data-ending-style:duration-100 data-ending-style:scale-98 data-ending-style:opacity-0 data-starting-style:scale-98 data-starting-style:opacity-0 app-no-drag">
            <ColorPickerPanel value={value} onChange={onChange} label={label} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
