/**
 * The language runtimes a person can pick for an app written up by hand: an app no detector
 * recognised (a game server, a script, a binary), or one whose found plan they changed. The engine
 * installs the runtime and its commands find it on PATH; with none, commands come from this
 * computer's PATH as they are. Versions match what the detectors default to when an app doesn't
 * name one.
 */
export interface RuntimeChoice {
  /** The runtime's name in a plan (`plan.runtime.name`). */
  name: string;
  label: string;
  /** Used when the person doesn't change it; any supported version then does (`flexible`). */
  defaultVersion: string;
  /** What a version looks like, for the field's hint. */
  versionHint: string;
  /** A typical start command, as a placeholder. */
  startExample: string;
}

export const RUNTIME_CHOICES: readonly RuntimeChoice[] = [
  {
    name: "java",
    label: "Java",
    defaultVersion: "21",
    versionHint: "A major version, like 21 or 25.",
    startExample: "java -Xmx2G -jar server.jar nogui",
  },
  {
    name: "node",
    label: "Node.js",
    defaultVersion: "26",
    versionHint: "A version or range, like 24 or 22.12.",
    startExample: "node server.js",
  },
  {
    name: "python",
    label: "Python",
    defaultVersion: "3.13",
    versionHint: "A minor version, like 3.12.",
    startExample: "python app.py",
  },
  {
    name: "go",
    label: "Go",
    defaultVersion: "1",
    versionHint: "The oldest version that works, like 1.23. 1 means the newest.",
    startExample: "go run .",
  },
  {
    name: "dotnet",
    label: ".NET",
    defaultVersion: "10.0",
    versionHint: "A channel, like 8.0 or 10.0.",
    startExample: "dotnet run",
  },
  {
    name: "ruby",
    label: "Ruby",
    defaultVersion: "3.4",
    versionHint: "A minor version, like 3.3.",
    startExample: "ruby app.rb",
  },
  {
    name: "php",
    label: "PHP",
    defaultVersion: "8.4",
    versionHint: "A minor version, like 8.3.",
    startExample: "php -S 0.0.0.0:${PORT}",
  },
  {
    name: "rust",
    label: "Rust",
    defaultVersion: "stable",
    versionHint: "A channel or version, like stable or 1.82.0.",
    startExample: "cargo run --release",
  },
];
