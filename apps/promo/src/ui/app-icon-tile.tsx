import { Logo } from "@app/components/brand/logo";
import { BLUE } from "./backdrop";

/** The app icon: the client's mark in white on its blue tile (apps/client/build/icon.svg). */
export function IconTile({ size, inverted = false }: { size: number; inverted?: boolean }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: size,
        height: size,
        borderRadius: size * 0.226,
        color: inverted ? BLUE.deep : "#fff",
        background: inverted ? "#fff" : `linear-gradient(${BLUE.light}, ${BLUE.deep})`,
        boxShadow: `0 ${size * 0.08}px ${size * 0.24}px rgb(11 20 96 / ${inverted ? 0.25 : 0.28})`,
      }}
    >
      <span style={{ width: size * 0.7, height: size * 0.7 }}>
        <Logo className="size-full" />
      </span>
    </span>
  );
}
