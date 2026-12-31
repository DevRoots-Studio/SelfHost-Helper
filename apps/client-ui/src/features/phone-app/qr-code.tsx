import { encode } from "uqr";
import { cn } from "../../lib/cn";

/** A QR code as one path. Always dark on white with a quiet edge, also in dark mode: cameras need it. */
export function QrCode({
  text,
  label,
  className,
}: {
  text: string;
  label: string;
  className?: string;
}) {
  const { data, size } = encode(text, { ecc: "M", border: 0 });
  const path = data
    .flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : "")))
    .join("");
  return (
    <svg
      viewBox={`-3 -3 ${size + 6} ${size + 6}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
      className={cn("rounded-xl border border-border bg-white", className)}
    >
      <path d={path} fill="black" />
    </svg>
  );
}
