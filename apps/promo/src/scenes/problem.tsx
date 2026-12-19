import type { ReactNode } from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { PROBLEM, SCENES } from "../timing";
import { Canvas, Wash } from "../ui/backdrop";
import { mix, settle } from "../ui/motion";
import { Card, Typed } from "../ui/words";

const FILES: {
  name: string;
  x: number;
  y: number;
  width: number;
  tilt: number;
  lines: readonly string[];
  dark?: boolean;
}[] = [
  {
    name: "Dockerfile",
    x: 330,
    y: 215,
    width: 500,
    tilt: -5,
    lines: ["FROM node:24-slim", "WORKDIR /app", "COPY package.json ./", "RUN pnpm install"],
  },
  {
    name: "Terminal",
    x: 1570,
    y: 860,
    width: 560,
    tilt: -4,
    dark: true,
    lines: ["$ sudo systemctl restart shop", "Job for shop.service failed.", "$ journalctl -xe"],
  },
  {
    name: "nginx.conf",
    x: 1560,
    y: 225,
    width: 540,
    tilt: 4,
    lines: ["server {", "  listen 443 ssl;", "  proxy_pass http://app;", "}"],
  },
  {
    name: "shop.service",
    x: 345,
    y: 870,
    width: 520,
    tilt: 5,
    lines: ["[Service]", "ExecStart=/usr/bin/node .", "Restart=on-failure"],
  },
  {
    name: "Terminal",
    x: 950,
    y: 150,
    width: 520,
    tilt: 1.5,
    dark: true,
    lines: ["$ certbot renew", "Challenge failed for domain"],
  },
  {
    name: "docker-compose.yml",
    x: 960,
    y: 945,
    width: 500,
    tilt: -2,
    lines: ["services:", "  shop:", '    ports: ["80:3000"]'],
  },
];

function FileCard({ name, dark, children }: { name: string; dark?: boolean; children: ReactNode }) {
  return (
    <div
      style={{
        borderRadius: 22,
        overflow: "hidden",
        backgroundColor: dark ? "#18181b" : "#fff",
        color: dark ? "#d4d4d8" : "#52525b",
        border: `1px solid ${dark ? "#27272a" : "#dbe4f5"}`,
        boxShadow: "0 30px 70px rgb(38 57 201 / 0.16)",
        fontFamily: '"Geist Mono Variable"',
        fontSize: 27,
        lineHeight: 1.55,
      }}
    >
      <div
        style={{
          padding: "14px 24px",
          fontSize: 22,
          color: dark ? "#a1a1aa" : "#71717a",
          borderBottom: `1px solid ${dark ? "#27272a" : "#e8eefa"}`,
        }}
      >
        {name}
      </div>
      <div style={{ padding: "16px 24px 20px", whiteSpace: "pre" }}>{children}</div>
    </div>
  );
}

/** Everything hosting usually asks for flies in and crowds the question. */
export function Problem() {
  const frame = useCurrentFrame();
  // The pile keeps closing in on the words.
  const crowd = (frame / SCENES.problem) ** 1.6;
  return (
    <AbsoluteFill>
      <Canvas />
      <Wash opacity={settle(frame, 10, 40) * 0.8} />
      {FILES.map((file, i) => {
        const t = settle(frame, PROBLEM.cards + i * PROBLEM.cardStep, 26);
        const x = mix(crowd, file.x, mix(0.13, file.x, 960));
        const y = mix(crowd, file.y, mix(0.13, file.y, 540));
        return (
          <div
            key={i}
            style={{
              position: "absolute",
              left: x,
              top: y,
              width: file.width,
              translate: `calc(-50% + ${(1 - t) * (file.x - 960) * 0.7}px) calc(-50% + ${(1 - t) * (file.y - 540) * 0.9}px)`,
              scale: mix(t, 2, 1) * mix(crowd, 1, 1.12),
              rotate: `${file.tilt * mix(t, 2.5, 1) + Math.sin(frame / 22 + i) * 0.5}deg`,
              filter: t < 0.99 ? `blur(${(1 - t) * 14}px)` : undefined,
              opacity: Math.min(1, t * 3),
            }}
          >
            <FileCard name={file.name} dark={file.dark}>
              {file.lines.map((line, n) => (
                <div key={n} style={/failed/i.test(line) ? { color: "#f87171" } : undefined}>
                  {line}
                </div>
              ))}
            </FileCard>
          </div>
        );
      })}
      <Card style={{ scale: 0.8 + crowd * 0.04 }}>
        <Typed
          text="Suddenly, you’re a sysadmin?"
          keyword="sysadmin?"
          start={PROBLEM.type}
          perLetter={1.1}
        />
      </Card>
    </AbsoluteFill>
  );
}
