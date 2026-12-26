/**
 * The roof of the app icon's house, at the icon's own angle, as wide as whatever holds it. The
 * walls are the element below it (.house in styles/house.css), which this overlaps by a hair.
 */
export function Roof() {
  return (
    <svg className="roof" viewBox="0 0 478 215" aria-hidden>
      <path
        fill="currentColor"
        d="M0 215c0-17 5.5-30 17-39L230 4c5.5-5 12.5-5 18 0l213 172c11.5 9 17 22 17 39Z"
      />
    </svg>
  );
}
