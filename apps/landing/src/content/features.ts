import { asset } from "../lib/asset";

/** The feature rows (sections/features.tsx). Wording follows the README's "What it does". */
export type Feature = {
  id: string;
  name: string;
  line: string;
  detail: string;
  /** Two stops for the row's shape, from the cobalt family. */
  colors: [string, string];
  shape: "pill" | "arch" | "stack" | "drop" | "seal";
  /** With its real size, so the page keeps its height while the image loads. */
  shot?: { src: string; alt: string; width: number; height: number };
};

export const FEATURES: Feature[] = [
  {
    id: "running",
    name: "Keeps running",
    line: "It restarts your app when it crashes and starts it again when the computer does.",
    detail: "Close the window and your apps keep going. The engine runs on its own.",
    colors: ["#ffffff", "#8fa4ff"],
    shape: "pill",
  },
  {
    id: "online",
    name: "Goes online",
    line: "Use your own domain with automatic HTTPS, or a Cloudflare tunnel when you can't open ports.",
    detail: "No reverse proxy to set up. Certificates are set up and renewed for you.",
    colors: ["#8fa4ff", "#2f4bff"],
    shape: "arch",
    shot: {
      src: asset("shots/tunnel.png"),
      width: 776,
      height: 860,
      alt: "An app's Tunnel tab: a quick link or your own domain",
    },
  },
  {
    id: "current",
    name: "Stays current",
    line: "Deploy on every push from GitHub, GitLab, Gitea, Forgejo or Bitbucket, or on a schedule.",
    detail: "Every deployment is kept, with its errors in plain words.",
    colors: ["#ffffff", "#c3ceff"],
    shape: "stack",
  },
  {
    id: "databases",
    name: "Databases",
    line: "PostgreSQL, MySQL, MariaDB, Redis or MongoDB in one click, connected to your app for you.",
    detail: "The connection setting lands in your app's environment, ready on its next start.",
    colors: ["#5b74ff", "#1a2fc4"],
    shape: "drop",
    shot: {
      src: asset("shots/database.png"),
      width: 1033,
      height: 791,
      alt: "Connecting a Redis database adds REDIS_URL",
    },
  },
  {
    id: "backups",
    name: "Backups",
    line: "Save every app's settings and secrets in one passphrase-sealed file, and restore it anywhere.",
    detail: "Move to a new computer without setting anything up twice.",
    colors: ["#c3ceff", "#2f4bff"],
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
