/** The feature rows (sections/features.tsx). Wording follows the README's "What it does". */
export type Feature = {
  id: string;
  name: string;
  line: string;
  detail: string;
  /** Two stops for the row's shape, and the title color. */
  colors: [string, string];
  shape: "pill" | "arch" | "stack" | "drop" | "seal";
  shot?: { src: string; alt: string };
};

export const FEATURES: Feature[] = [
  {
    id: "running",
    name: "Keeps running",
    line: "It restarts your app when it crashes and starts it again when the computer does.",
    detail: "Close the window and your apps keep going. The engine runs on its own.",
    colors: ["#7ef0a8", "#1fa860"],
    shape: "pill",
  },
  {
    id: "online",
    name: "Goes online",
    line: "Use your own domain with automatic HTTPS, or a Cloudflare tunnel when you can't open ports.",
    detail: "No reverse proxy to set up. Certificates are set up and renewed for you.",
    colors: ["#9fb4ff", "#2f4fe0"],
    shape: "arch",
    shot: { src: "/shots/tunnel.png", alt: "An app's Tunnel tab: a quick link or your own domain" },
  },
  {
    id: "current",
    name: "Stays current",
    line: "Deploy on every push from GitHub, GitLab, Gitea, Forgejo or Bitbucket, or on a schedule.",
    detail: "Every deployment is kept, with its errors in plain words.",
    colors: ["#ffd27a", "#f08a1c"],
    shape: "stack",
  },
  {
    id: "databases",
    name: "Databases",
    line: "PostgreSQL, MySQL, MariaDB, Redis or MongoDB in one click, connected to your app for you.",
    detail: "The connection setting lands in your app's environment, ready on its next start.",
    colors: ["#ffa596", "#e2453a"],
    shape: "drop",
    shot: { src: "/shots/database.png", alt: "Connecting a Redis database adds REDIS_URL" },
  },
  {
    id: "backups",
    name: "Backups",
    line: "Save every app's settings and secrets in one passphrase-sealed file, and restore it anywhere.",
    detail: "Move to a new computer without setting anything up twice.",
    colors: ["#8ff0e6", "#14a398"],
    shape: "seal",
  },
];

export const RUNTIMES = [
  "Node.js",
  "Python",
  "Go",
  "Java",
  ".NET",
  "Ruby",
  "PHP",
  "Rust",
  "Static sites",
];
export const AND_THE_REST = ["Game servers", "Bots", "Your own tools"];
