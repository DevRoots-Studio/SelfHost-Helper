import { Logo } from "../components/brand/logo";

/** The name and the way around, on the blue either side of the roof. */
export function Sky() {
  return (
    <header className="sky">
      <a href="#top" className="name">
        <Logo />
        SelfHost Helper
      </a>
      <nav aria-label="Page">
        <a href="#does">What it does</a>
        <a href="#get" className="wide">
          Install
        </a>
      </nav>
    </header>
  );
}
