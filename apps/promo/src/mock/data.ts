import type {
  Deployment,
  Project,
  Service,
  ServiceStats,
  TunnelStatus,
  WhoAmIOutput,
} from "@selfhost/contracts";
import { NOW } from "./environment";

export const WORKSPACE = "home";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const me: WhoAmIOutput = {
  workspaceId: WORKSPACE,
  userId: "sam",
  deviceId: "laptop",
  displayName: "Sam",
  workspaceName: "Home server",
  isOwner: true,
  // Every permission, so every control shows.
  permissions: String((1n << 46n) - 1n),
};

export const connections = [
  { id: WORKSPACE, label: "Home server", kind: "local", state: "connected" },
];

interface AppSpec {
  id: string;
  name: string;
  color: string;
  icon: string;
  port: number | null;
  startedAgo: number;
  kind?: Service["kind"];
  status?: Service["status"];
  start?: [string, ...string[]];
}

export function makeApp(spec: AppSpec): Project {
  const startedAt = NOW - spec.startedAgo;
  const [command, ...args] = spec.start ?? ["pnpm", "start"];
  const deployment: Deployment = {
    id: `${spec.id}-d3`,
    serviceId: `${spec.id}-web`,
    number: 3,
    trigger: "manual",
    revision: null,
    state: "running",
    error: null,
    createdAt: startedAt,
    startedAt,
    finishedAt: null,
  };
  return {
    id: spec.id,
    name: spec.name,
    slug: spec.id,
    description: null,
    color: spec.color,
    icon: spec.icon,
    categoryId: null,
    createdAt: NOW - 30 * DAY,
    updatedAt: startedAt,
    services: [
      {
        id: `${spec.id}-web`,
        projectId: spec.id,
        name: "web",
        kind: spec.kind ?? "web",
        driver: "native",
        source: { type: "localPath", path: `/home/sam/apps/${spec.id}` },
        plan: {
          detector: "node",
          confidence: 0.95,
          runtime: { name: "node", version: "24", source: "managed" },
          packageManager: "pnpm",
          install: [{ command: "pnpm", args: ["install", "--frozen-lockfile"] }],
          build: [{ command: "pnpm", args: ["run", "build"] }],
          start: { command, args },
          workdir: ".",
          ports: spec.port === null ? [] : [{ name: "web", target: spec.port, protocol: "http" }],
          env: [],
          notes: [],
        },
        restartPolicy: "always",
        autoStart: true,
        limits: { cpus: null, memoryMb: null },
        port: spec.port,
        url: spec.port === null ? null : `http://localhost:${spec.port}`,
        status: spec.status ?? "running",
        latestDeployment: deployment,
      },
    ],
  };
}

export const apps: Project[] = [
  makeApp({
    id: "shop",
    name: "Shop",
    color: "indigo",
    icon: "cart",
    port: 3000,
    startedAgo: 2 * DAY,
  }),
  makeApp({
    id: "blog",
    name: "Blog",
    color: "pink",
    icon: "book",
    port: 3001,
    startedAgo: 5 * DAY,
  }),
  makeApp({
    id: "photos",
    name: "Family photos",
    color: "amber",
    icon: "heart",
    port: 8080,
    startedAgo: 12 * DAY,
  }),
  makeApp({
    id: "chat-bot",
    name: "Chat bot",
    color: "violet",
    icon: "bot",
    port: null,
    kind: "worker",
    startedAgo: 9 * HOUR,
  }),
  makeApp({
    id: "game-server",
    name: "Game server",
    color: "emerald",
    icon: "game",
    port: 25565,
    startedAgo: 3 * HOUR,
  }),
  makeApp({
    id: "api",
    name: "API",
    color: "sky",
    icon: "server",
    port: 4000,
    kind: "api",
    startedAgo: 26 * MINUTE,
  }),
];

export const offTunnel: TunnelStatus = {
  configured: false,
  kind: null,
  hostname: null,
  autoStart: true,
  state: "off",
  publicUrl: null,
  error: null,
  logs: [],
};

const MB = 1024 * 1024;

/** A quiet, busy-enough app: the samples slide one step per `tick`, so the line moves. */
export function makeStats(opts: {
  tick: number;
  uptimeMs: number;
  restarts: number;
  live: boolean;
}): ServiceStats {
  const at = (i: number) => {
    const n = i + opts.tick;
    const wave = Math.sin(n * 0.35) * 5 + Math.sin(n * 0.13 + 2) * 7 + Math.sin(n * 0.9) * 2;
    return {
      t: NOW - (59 - i) * 2000,
      cpu: Math.max(1, 22 + wave),
      memory: Math.round((212 + Math.sin(n * 0.11) * 14 + i * 0.3) * MB),
    };
  };
  const history = Array.from({ length: 60 }, (_, i) => at(i));
  const last = history.at(-1)!;
  return {
    running: opts.live,
    pid: opts.live ? 48213 + opts.restarts * 94 : null,
    startedAt: opts.live ? NOW - opts.uptimeMs : null,
    restarts: opts.restarts,
    processes: opts.live ? 3 : 0,
    cpu: opts.live ? last.cpu : null,
    memory: opts.live ? last.memory : null,
    history,
    intervalMs: 2000,
    host: { cores: 8, memory: 16 * 1024 * MB, freeMemory: 9 * 1024 * MB },
  };
}
