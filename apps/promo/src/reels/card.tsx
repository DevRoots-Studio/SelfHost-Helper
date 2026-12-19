import { Img, staticFile } from "remotion";
import type { ScreenName } from "./screens";

/** Height over width: a little off the bottom, where half of the next panel would show. */
export const CARD_RATIO = 716 / 1280;

/** A picture of one of the client's screens (`pnpm screens`), centred on a point. */
export function Card({
  screen,
  x,
  y,
  width,
  turn = 0,
  radius = 26,
  smear = 0,
  opacity = 1,
}: {
  screen: ScreenName;
  x: number;
  y: number;
  width: number;
  /** Degrees. */
  turn?: number;
  radius?: number;
  /** Blur along the way it's moving, in pixels. */
  smear?: number;
  opacity?: number;
}) {
  const height = width * CARD_RATIO;
  const id = `smear-${Math.round(smear)}`;
  return (
    <>
      {smear >= 1 && (
        <svg width="0" height="0" style={{ position: "absolute" }}>
          <filter id={id} x="-20%" width="140%" y="0" height="100%">
            <feGaussianBlur stdDeviation={`${Math.round(smear)} 0`} />
          </filter>
        </svg>
      )}
      <Img
        src={staticFile(`reels/${screen}.jpeg`)}
        style={{
          position: "absolute",
          left: x - width / 2,
          top: y - height / 2,
          width,
          height,
          maxWidth: "none",
          objectFit: "cover",
          objectPosition: "top",
          outline: "2px solid #ffffff2e",
          borderRadius: radius,
          rotate: `${turn}deg`,
          opacity,
          filter: smear >= 1 ? `url(#${id})` : undefined,
        }}
      />
    </>
  );
}
