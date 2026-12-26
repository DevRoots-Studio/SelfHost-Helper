/** The window onto the sky, with shutters that open. */
export function Shutters() {
  return (
    <div className="lookout">
      <svg viewBox="0 0 240 250" aria-hidden>
        <defs>
          <clipPath id="arch">
            <path d="M20 250V108a100 100 0 0 1 200 0v142Z" />
          </clipPath>
        </defs>
        <g clipPath="url(#arch)">
          <rect width="240" height="250" className="sky-fill" />
          <g className="passing">
            <rect x="92" y="104" width="62" height="19" rx="7" />
            <rect x="66" y="128" width="112" height="19" rx="7" />
            <rect x="46" y="152" width="154" height="19" rx="7" />
            <circle cx="143" cy="113.5" r="3.5" />
            <circle cx="167" cy="137.5" r="3.5" />
            <circle cx="189" cy="161.5" r="3.5" />
          </g>
          <rect x="20" width="100" height="250" className="shutter left" />
          <rect x="120" width="100" height="250" className="shutter right" />
        </g>
      </svg>
      <p>app.example.com</p>
    </div>
  );
}

/** The letterbox: a push arrives, and in it goes. */
export function Letterbox() {
  return (
    <svg className="letterbox" viewBox="0 0 240 280" aria-hidden>
      <defs>
        <clipPath id="above-slot">
          <rect width="240" height="127" y="-20" />
        </clipPath>
      </defs>
      <rect x="108" y="180" width="24" height="100" className="post" />
      <path d="M30 206V116a50 50 0 0 1 50-50h80a50 50 0 0 1 50 50v90Z" className="box" />
      <rect x="56" y="100" width="128" height="14" rx="7" className="mouth" />
      <g clipPath="url(#above-slot)">
        <g className="letter">
          <rect x="70" y="42" width="100" height="72" rx="8" />
          <path d="m78 51 42 32 42-32" />
        </g>
      </g>
      <circle cx="182" cy="172" r="8" className="lamp" />
    </svg>
  );
}

/** The safe, whose dial turns to lock it. */
export function Safe() {
  return (
    <svg className="safe" viewBox="0 0 240 230" aria-hidden>
      <path d="M40 206h34v24H40zM166 206h34v24h-34z" className="body" />
      <rect x="10" y="4" width="220" height="210" rx="26" className="body" />
      <rect x="34" y="28" width="172" height="162" rx="14" className="door" />
      {Array.from({ length: 12 }, (_, i) => (
        <rect
          key={i}
          x="117"
          y="46"
          width="6"
          height="12"
          rx="3"
          className="tick"
          transform={`rotate(${i * 30} 120 109)`}
        />
      ))}
      <g className="dial">
        <circle cx="120" cy="109" r="42" />
        <rect x="115" y="74" width="10" height="30" rx="5" />
      </g>
    </svg>
  );
}
