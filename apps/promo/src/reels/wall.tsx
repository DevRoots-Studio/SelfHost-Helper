import { AbsoluteFill } from "remotion";
import { CARD_RATIO, Card } from "./card";
import type { ScreenName } from "./screens";
import { SIZE } from "./timing";

const COLUMNS: readonly (readonly ScreenName[])[] = [
  ["code", "home", "tunnel", "git", "console", "overview"],
  ["overview", "console", "deployments", "home", "code", "tunnel"],
  ["git", "tunnel", "overview", "console", "home", "deployments"],
];
const WIDTH = 620;
const GAP = 30;
const PITCH = WIDTH * CARD_RATIO + GAP;

/** The client's screens as a tilted wall, its columns sliding past each other. */
export function Wall({ frame }: { frame: number }) {
  return (
    <AbsoluteFill style={{ rotate: "-14deg", scale: 1.08 + frame * 0.001 }}>
      {COLUMNS.map((screens, column) =>
        screens.map((screen, i) => (
          <Card
            key={`${column}-${i}`}
            screen={screen}
            x={SIZE.width / 2 + (column - 1) * (WIDTH + GAP)}
            y={SIZE.height / 2 + (i - 2.5) * PITCH + (column % 2 ? -1 : 1) * (frame * 3 - 60)}
            width={WIDTH}
            radius={18}
          />
        )),
      )}
    </AbsoluteFill>
  );
}
