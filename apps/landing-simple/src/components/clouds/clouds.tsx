type Bar = { x: number; width: number };

/** Clouds stacked from the logo's server bars, lights included. Placed in styles/clouds.css. */
const SHAPES: Bar[][] = [
  [
    { x: 74, width: 78 },
    { x: 34, width: 156 },
    { x: 0, width: 220 },
  ],
  [
    { x: 40, width: 96 },
    { x: 0, width: 190 },
    { x: 26, width: 120 },
  ],
  [
    { x: 96, width: 70 },
    { x: 48, width: 140 },
    { x: 0, width: 236 },
    { x: 60, width: 110 },
  ],
];

const HEIGHT = 24;
const STEP = 30;

function Cloud({ shape }: { shape: Bar[] }) {
  const width = Math.max(...shape.map((bar) => bar.x + bar.width));
  return (
    <svg className="cloud" viewBox={`0 0 ${width} ${shape.length * STEP - (STEP - HEIGHT)}`}>
      {shape.map((bar, i) => (
        <g key={bar.x}>
          <rect x={bar.x} y={i * STEP} width={bar.width} height={HEIGHT} rx={HEIGHT * 0.36} />
          <circle cx={bar.x + bar.width - 13} cy={i * STEP + HEIGHT / 2} r="4" />
        </g>
      ))}
    </svg>
  );
}

export function Clouds() {
  return (
    <div className="clouds" aria-hidden>
      {[0, 1, 1, 2, 2, 0, 1, 2].map((shape, i) => (
        <Cloud key={i} shape={SHAPES[shape]!} />
      ))}
    </div>
  );
}
