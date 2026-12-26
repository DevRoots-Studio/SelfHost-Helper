import { LINKS } from "../../content/site";

/** The front door. It opens for the download, and is another way to it for the pointer only. */
export function FrontDoor() {
  return (
    <a href={LINKS.releases} className="front-door" aria-hidden tabIndex={-1}>
      <svg viewBox="0 0 160 270">
        <path d="M0 270V80a80 80 0 0 1 160 0v190Z" className="frame" />
        <path d="M14 270V80a66 66 0 0 1 132 0v190Z" className="beyond" />
        <path d="M80 118v78M50 168l30 30 30-30" className="arrow" />
        <g className="leaf">
          <path d="M14 270V80a66 66 0 0 1 132 0v190Z" />
          <path d="M42 112V80a38 38 0 0 1 76 0v32Z" className="pane" />
          <circle cx="126" cy="172" r="7" className="knob" />
        </g>
      </svg>
    </a>
  );
}
