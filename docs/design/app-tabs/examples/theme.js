/*
 * Shared by the example pages: the client's tokens (apps/client-ui/src/styles/theme.css, a copy
 * kept short) for Tailwind's browser build, plus the page chrome (light/dark switch). These pages
 * are standalone: nothing in the app imports them.
 */
const fonts = document.createElement("link");
fonts.rel = "stylesheet";
fonts.href =
  "https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500&family=Instrument+Serif&display=swap";
document.head.append(fonts);

const theme = document.createElement("style");
theme.type = "text/tailwindcss";
theme.textContent = String.raw`
@custom-variant dark (&:is(.dark, .dark *));
@theme {
  --font-sans: "Geist", system-ui, sans-serif;
  --font-mono: "Geist Mono", ui-monospace, monospace;
  --font-heading: "Instrument Serif", Georgia, serif;
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
  --ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);
  --default-transition-timing-function: ease;
  --color-zinc-25: oklch(99.2% 0 0);
}
@theme inline {
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-card: var(--card);
  --color-popover: var(--popover);
  --color-primary: var(--primary);
  --color-primary-foreground: var(--primary-foreground);
  --color-muted: var(--muted);
  --color-muted-foreground: var(--muted-foreground);
  --color-accent: var(--accent);
  --color-destructive: var(--destructive);
  --color-destructive-foreground: var(--destructive-foreground);
  --color-success: var(--success);
  --color-success-foreground: var(--success-foreground);
  --color-warning: var(--warning);
  --color-warning-foreground: var(--warning-foreground);
  --color-border: var(--border);
  --color-input: var(--input);
  --color-ring: var(--ring);
  --color-sidebar: var(--sidebar);
}
:root {
  color-scheme: light;
  --code-font-size: 13px;
  --background: var(--color-zinc-25);
  --foreground: var(--color-zinc-900);
  --card: var(--color-white);
  --popover: var(--color-white);
  --primary: oklch(0.488 0.217 264);
  --primary-foreground: var(--color-white);
  --muted: var(--color-zinc-50);
  --muted-foreground: var(--color-zinc-500);
  --accent: var(--color-zinc-100);
  --destructive: var(--color-red-500);
  --destructive-foreground: var(--color-red-700);
  --success: var(--color-emerald-500);
  --success-foreground: var(--color-emerald-700);
  --warning: var(--color-amber-500);
  --warning-foreground: var(--color-amber-700);
  --border: var(--color-zinc-200);
  --input: var(--color-zinc-300);
  --ring: var(--primary);
  --sidebar: var(--color-zinc-50);
}
.dark {
  color-scheme: dark;
  --background: #000;
  --foreground: var(--color-neutral-100);
  --card: color-mix(in srgb, var(--color-neutral-950) 97%, var(--color-white));
  --popover: var(--card);
  --primary: oklch(0.571 0.21 264);
  --muted: --alpha(var(--color-white) / 3%);
  --muted-foreground: var(--color-neutral-400);
  --accent: --alpha(var(--color-white) / 4%);
  --destructive-foreground: var(--color-red-400);
  --success-foreground: var(--color-emerald-400);
  --warning-foreground: var(--color-amber-400);
  --border: --alpha(var(--color-white) / 8%);
  --input: --alpha(var(--color-white) / 11%);
  --sidebar: var(--card);
}
@layer base {
  * { border-color: var(--border); }
  body {
    background: var(--background);
    color: var(--foreground);
    font-family: var(--font-sans);
    -webkit-font-smoothing: antialiased;
  }
}
`;
document.head.append(theme);

/** The bar at the top of every example: title, the rules it shows, and a light/dark switch. */
window.examplePage = ({ title, rules, home = "App tabs examples" }) => {
  const bar = document.createElement("header");
  bar.className =
    "sticky top-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-background/90 px-6 py-3 backdrop-blur";
  bar.innerHTML = `
    <a href="index.html" class="text-sm text-muted-foreground hover:text-foreground rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">${home}</a>
    <span aria-hidden="true" class="text-muted-foreground">/</span>
    <h1 class="text-sm font-semibold">${title}</h1>
    <span class="text-xs text-muted-foreground">Rules ${rules}</span>
    <button type="button" id="theme-toggle" class="ms-auto h-7 rounded-md border border-input px-2.5 text-xs font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">Dark</button>`;
  document.body.prepend(bar);
  const toggle = bar.querySelector("#theme-toggle");
  const apply = (dark) => {
    document.documentElement.classList.toggle("dark", dark);
    toggle.textContent = dark ? "Light" : "Dark";
  };
  try {
    apply(location.hash === "#dark" || localStorage.getItem("examples-theme") === "dark");
  } catch {
    apply(location.hash === "#dark");
  }
  toggle.addEventListener("click", () => {
    const dark = !document.documentElement.classList.contains("dark");
    apply(dark);
    try {
      localStorage.setItem("examples-theme", dark ? "dark" : "light");
    } catch {
      /* private window: the switch still works for this visit */
    }
  });
};

/** Relative time the way A6 says: Intl, never hand-built strings. */
window.relative = (ms) => {
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  const s = Math.round((ms - Date.now()) / 1000);
  for (const [unit, size] of [
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
  ]) {
    if (Math.abs(s) >= size) return rtf.format(Math.round(s / size), unit);
  }
  return rtf.format(0, "minute");
};
