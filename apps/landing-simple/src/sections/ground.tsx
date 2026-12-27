import { LINKS } from "../content/site";

/** Below the house. */
export function Ground() {
  return (
    <footer className="ground">
      <p>Source-available. Free to use and modify, including commercially.</p>
      <ul>
        <li>
          <a href={LINKS.show}>See the animated version</a>
        </li>
        <li>
          <a href={LINKS.license}>License</a>
        </li>
        <li>
          <a href={LINKS.status}>What’s next</a>
        </li>
        <li>
          <a href={LINKS.issues}>Report a problem</a>
        </li>
      </ul>
    </footer>
  );
}
