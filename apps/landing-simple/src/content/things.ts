/**
 * What the things in the rooms tell you when you use them. Everything here is checked against the
 * code: the detectors (plugins/detectors), the default roles (packages/domain), the database
 * catalogue (packages/contracts) and the supervisor's restart policy.
 */
export type Thing = { name: string; says: string };

/** Two shelves: what it recognises. */
export const BOOKS: Thing[][] = [
  [
    {
      name: "Node.js",
      says: "Next.js, Nuxt, Remix, React Router, SvelteKit, Astro, NestJS, Vite and plain Node servers.",
    },
    {
      name: "Python",
      says: "Django, FastAPI, Flask and Streamlit. Each app gets its own virtual environment.",
    },
    { name: "Go", says: "Gin, Echo, Fiber, chi and Gorilla mux, built from your go.mod." },
    { name: "Java", says: "Spring Boot and Quarkus, with Maven or Gradle." },
    { name: ".NET", says: "ASP.NET Core and console apps." },
    { name: "Ruby", says: "Rails, Sinatra and Jekyll, with Bundler." },
  ],
  [
    { name: "PHP", says: "Laravel, Symfony, Slim and plain PHP sites, with Composer." },
    { name: "Rust", says: "Axum, Actix Web, Rocket and Warp, built in release mode." },
    { name: "Static sites", says: "A folder with an index.html is enough." },
    { name: "Game servers", says: "You give the start command and say it answers on a TCP port." },
    { name: "Bots", says: "You say it answers on no port at all, and it runs in the background." },
    {
      name: "Your own tools",
      says: "Pick a runtime and version, or none, then your install, build and start commands.",
    },
  ],
];

export const JARS: (Thing & { setting: string })[] = [
  { name: "PostgreSQL", setting: "DATABASE_URL" },
  { name: "MySQL", setting: "DATABASE_URL" },
  { name: "MariaDB", setting: "DATABASE_URL" },
  { name: "Redis", setting: "REDIS_URL" },
  { name: "MongoDB", setting: "MONGODB_URL" },
].map((jar) => ({ ...jar, says: "Your app gets its address and password as the secret" }));

/** The roles every workspace starts with, from the fewest permissions to the most. */
export const KEYS: Thing[] = [
  { name: "Viewer", says: "Sees apps, their logs, and their CPU and memory." },
  {
    name: "Operator",
    says: "Also stops and restarts apps, puts them online, and manages backups.",
  },
  {
    name: "Developer",
    says: "Adds, deploys and restarts apps, and edits their code, Git and settings.",
  },
  { name: "Admin", says: "Does everything, including inviting people and giving out roles." },
];

/** The apps in the screenshots. */
export const APPS = ["hello-app", "guestbook", "A web page"];

export const VIEWS = [
  {
    id: "domain",
    name: "Domain",
    sign: "app.example.com",
    says: "HTTPS is set up and renewed for you.",
  },
  {
    id: "quick",
    name: "Quick link",
    sign: "….trycloudflare.com",
    says: "No account and no open ports. The address changes each time it starts.",
  },
  {
    id: "closed",
    name: "Closed",
    sign: "127.0.0.1:41001",
    says: "Only this computer can open the app.",
  },
] as const;

export const SCREENS = [
  {
    id: "overview",
    name: "Overview",
    alt: "An app’s Overview: who can reach it, how long it has been up, live CPU and memory, and its last versions",
  },
  {
    id: "console",
    name: "Console",
    alt: "An app’s Console: its log, and node --version just run in its folder",
  },
  {
    id: "code",
    name: "Code",
    alt: "An app’s Code tab: its files, and server.js open in the editor",
  },
  {
    id: "git",
    name: "Git",
    alt: "An app’s Git tab: one changed file, with its added and removed lines, ready to commit",
  },
] as const;
