import { useId, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import "./phone-scene.css";

/**
 * What the phone app does, in one small loop: a tap on a stopped app, a light along the wire to
 * the computer, and the app runs. Drawn with the theme's own colors, so it fits every theme.
 *
 * What's drawn here, without the motion, is the end of the story: that's what it rests on after
 * its last loop, and all that's shown under reduced motion.
 */
export function PhoneScene({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg
      viewBox="0 0 320 180"
      role="img"
      aria-label="A stopped app is started from a phone, and runs on the computer."
      className={cn("phone-scene block w-full select-none", className)}
    >
      <defs>
        <clipPath id={`${id}-screen`}>
          <rect x="30" y="20" width="132" height="190" rx="15" />
        </clipPath>
        <clipPath id={`${id}-wire`}>
          <rect x="168" y="84" width="58" height="8" />
        </clipPath>
        <linearGradient id={`${id}-light`}>
          <stop offset="0" stopColor="var(--success)" stopOpacity="0" />
          <stop offset="0.5" stopColor="var(--success)" />
          <stop offset="1" stopColor="var(--success)" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* The wire, and the light that carries the tap over and the answer back. */}
      <path
        d="M168 88H226"
        className="stroke-muted-foreground/45"
        strokeWidth="2"
        strokeDasharray="4 4"
      />
      <g clipPath={`url(#${id}-wire)`}>
        <rect
          className="scene-light"
          x="140"
          y="86.5"
          width="28"
          height="3"
          fill={`url(#${id}-light)`}
        />
      </g>

      {/* The computer: the house from the logo. */}
      <g className="scene-house">
        <circle cx="260" cy="88" r="34" className="fill-card stroke-border" />
        <circle cx="260" cy="88" r="34" className="scene-glow fill-success/10 stroke-success/60" />
        <path
          d="M260 68.5 243.2 82.2a2.8 2.8 0 0 0-1 2.2V101a3.6 3.6 0 0 0 3.6 3.6h28.4a3.6 3.6 0 0 0 3.6-3.6V84.4a2.8 2.8 0 0 0-1-2.2Z"
          className="fill-foreground"
        />
        <rect x="249" y="85.5" width="22" height="6" rx="2" className="fill-card" />
        <rect x="249" y="94.5" width="22" height="6" rx="2" className="fill-card" />
        <circle cx="266.5" cy="88.5" r="1.5" className="scene-lamp fill-success" />
        <circle cx="266.5" cy="97.5" r="1.5" className="scene-lamp fill-success" />
      </g>
      <text x="260" y="140" textAnchor="middle" className="fill-muted-foreground text-[9.5px]">
        Your computer
      </text>

      {/* The phone. It runs off the bottom edge. */}
      <rect x="25" y="15" width="142" height="200" rx="20" className="fill-zinc-900" />
      <rect
        x="25.5"
        y="15.5"
        width="141"
        height="199"
        rx="19.5"
        fill="none"
        className="stroke-zinc-700"
      />
      <g clipPath={`url(#${id}-screen)`}>
        <rect x="30" y="20" width="132" height="190" className="fill-background" />
        <g className="scene-home">
          <text x="40" y="51" className="fill-foreground font-heading text-[15px]">
            Welcome back
          </text>
          <Row y={61} name="Flower shop" color="var(--color-pink-500)" icon={<Flower />} tapped />
          <Row y={95} name="Order bot" color="var(--color-violet-500)" icon={<Bot />} />
          <Row y={129} name="Portfolio" color="var(--color-sky-500)" icon={<Globe />} />
        </g>
        <g className="scene-app">
          <rect x="30" y="20" width="132" height="190" className="fill-background" />
          <path
            d="m46 41-4 4 4 4"
            fill="none"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="stroke-foreground"
          />
          <text x="56" y="44" className="fill-foreground text-[9.5px] font-medium">
            Flower shop
          </text>
          <Status x={56} y={54} />
          <g className="scene-button">
            <rect x="40" y="65" width="112" height="22" rx="7" className="fill-primary" />
            <text
              x="96"
              y="79.5"
              textAnchor="middle"
              className="scene-start fill-primary-foreground text-[9.5px] font-medium"
            >
              Start
            </text>
            <text
              x="96"
              y="79.5"
              textAnchor="middle"
              className="scene-restart fill-primary-foreground text-[9.5px] font-medium"
            >
              Restart
            </text>
          </g>
          <rect
            x="40"
            y="95"
            width="112"
            height="110"
            rx="8"
            className="fill-zinc-950 stroke-border"
          />
          {["> npm run start", "Listening on 41000", "GET / 200", "GET /roses 200"].map(
            (line, i) => (
              <text
                key={line}
                x="48"
                y={111 + i * 14}
                className={`scene-line-${i + 1} fill-zinc-300 font-mono text-[7.5px]`}
              >
                {line}
              </text>
            ),
          )}
        </g>
      </g>
      <rect x="82" y="24.5" width="28" height="6" rx="3" className="fill-zinc-900" />

      <g className="scene-finger">
        <circle r="10" className="fill-foreground/20 stroke-background" strokeWidth="1.5" />
      </g>
    </svg>
  );
}

function Row({
  y,
  name,
  color,
  icon,
  tapped,
}: {
  y: number;
  name: string;
  color: string;
  icon: ReactNode;
  tapped?: boolean;
}) {
  return (
    <g>
      <rect x="38" y={y} width="116" height="29" rx="8" className="fill-card stroke-border" />
      {tapped && (
        <rect
          x="38"
          y={y}
          width="116"
          height="29"
          rx="8"
          className="scene-pressed fill-foreground/8"
        />
      )}
      <rect x="44" y={y + 6} width="17" height="17" rx="5" fill={color} />
      <g transform={`translate(52.5 ${y + 14.5})`}>{icon}</g>
      <text x="68" y={y + 13} className="fill-foreground text-[9px] font-medium">
        {name}
      </text>
      {tapped ? (
        <Status x={68} y={y + 23} />
      ) : (
        <StatusText x={68} y={y + 23} dot="fill-success" text="Running" />
      )}
    </g>
  );
}

/* The apps' icons, drawn around 0,0. */
const Flower = () => (
  <g fill="white">
    {[0, 72, 144, 216, 288].map((turn) => (
      <circle key={turn} cy="-3.2" r="2.1" transform={`rotate(${turn})`} />
    ))}
    <circle r="1.7" fill="var(--color-amber-300)" />
  </g>
);
const Bot = () => (
  <g fill="white">
    <rect x="-4.8" y="-2.6" width="9.6" height="7" rx="2" />
    <path d="M0-2.6V-5" stroke="white" strokeWidth="1" />
    <circle cy="-5.2" r="1" />
    <circle cx="-2" cy="0.8" r="1" fill="var(--color-violet-500)" />
    <circle cx="2" cy="0.8" r="1" fill="var(--color-violet-500)" />
  </g>
);
const Globe = () => (
  <g fill="none" stroke="white" strokeWidth="1">
    <circle r="4.8" />
    <ellipse rx="2.1" ry="4.8" />
    <path d="M-4.8 0H4.8" />
  </g>
);

/** The app's three states on top of each other; the timeline shows one at a time. */
function Status({ x, y }: { x: number; y: number }) {
  return (
    <>
      <StatusText x={x} y={y} dot="fill-destructive" text="Stopped" className="scene-stopped" />
      <StatusText x={x} y={y} dot="fill-primary" text="Starting…" className="scene-starting" />
      <StatusText x={x} y={y} dot="fill-success" text="Running" className="scene-running" />
    </>
  );
}

function StatusText({
  x,
  y,
  dot,
  text,
  className,
}: {
  x: number;
  y: number;
  dot: string;
  text: string;
  className?: string;
}) {
  return (
    <g className={className}>
      <circle cx={x + 2} cy={y - 2.5} r="2" className={dot} />
      <text x={x + 8} y={y} className="fill-muted-foreground text-[7.5px]">
        {text}
      </text>
    </g>
  );
}
