import { Logo } from "../components/brand/logo";
import { LINKS } from "../content/site";
import { underMainPage } from "../lib/asset";

const COLUMNS = [
  {
    title: "Get it",
    links: [
      { label: "Latest release", href: LINKS.releases },
      { label: "Source on GitHub", href: LINKS.repo },
      { label: "Report a problem", href: LINKS.issues },
    ],
  },
  {
    title: "Read",
    links: [
      { label: "What's done and next", href: LINKS.status },
      { label: "How it's built", href: LINKS.architecture },
      { label: "License", href: LINKS.license },
      ...(underMainPage ? [{ label: "The short version of this page", href: "/" }] : []),
    ],
  },
];

export function Footer() {
  return (
    <footer className="border-t border-line pt-16 pb-10">
      <div className="wrap">
        <div className="grid gap-12 md:grid-cols-[1fr_auto_auto] md:gap-24">
          <p className="max-w-[30ch] text-[1.1rem] leading-normal text-dim">
            SelfHost Helper is source-available under PolyForm Shield 1.0.0: free to use and modify,
            including commercially.
          </p>
          {COLUMNS.map((col) => (
            <div key={col.title}>
              <h2 className="text-[0.95rem] text-faint">{col.title}</h2>
              <ul className="mt-4 space-y-2.5">
                {col.links.map((link) => (
                  <li key={link.label}>
                    <a
                      href={link.href}
                      className="text-[1.05rem] transition-colors hover:text-brand-soft"
                    >
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div
          aria-hidden
          className="mt-24 flex items-end gap-[0.12em] text-[clamp(2.6rem,10.4vw,10.5rem)] leading-[0.8] font-semibold tracking-[-0.05em] text-ink-3"
        >
          <Logo className="w-[0.82em] shrink-0" />
          <span className="whitespace-nowrap">SelfHost Helper</span>
        </div>
        <p className="mt-10 text-[0.9rem] text-faint">
          © {new Date().getFullYear()} DevRoots Studio
        </p>
      </div>
    </footer>
  );
}
