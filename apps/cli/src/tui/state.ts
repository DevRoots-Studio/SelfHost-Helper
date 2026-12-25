/** Immutable state model for the interactive `selfhost ui` terminal dashboard. */
import type {
  Category,
  Deployment,
  Domain,
  DomainsState,
  EnvVar,
  GitCommit,
  GitStatus,
  HelloOutput,
  LogLine,
  Project,
  RemoteAccess,
  Service,
  ServiceStats,
  TerminalLine,
  TerminalSession,
  Toolchain,
  TunnelStatus,
  WhoAmIOutput,
} from "@selfhost/contracts";
import type { SavedWorkspace } from "../session/vault.js";

export type TuiTab = "overview" | "logs" | "env" | "git" | "network" | "system";

export const TUI_TABS: readonly { id: TuiTab; key: string; label: string }[] = [
  { id: "overview", key: "1", label: "Overview" },
  { id: "logs", key: "2", label: "Logs" },
  { id: "env", key: "3", label: "Env" },
  { id: "git", key: "4", label: "Git" },
  { id: "network", key: "5", label: "Network" },
  { id: "system", key: "6", label: "System" },
];

export type TuiModal =
  | { kind: "none" }
  | { kind: "help" }
  | { kind: "workspaces"; selectedIndex: number }
  | { kind: "exec"; input: string; running: boolean; output: string[] };

export interface SelectedAppDetail {
  serviceId: string;
  deployments: Deployment[];
  stats: ServiceStats | null;
  logs: LogLine[];
  logCursor: string | undefined;
  env: EnvVar[] | null;
  gitStatus: GitStatus | null;
  gitLog: GitCommit[] | null;
  tunnel: TunnelStatus | null;
  domains: Domain[] | null;
  terminalSessions: TerminalSession[];
  terminalLines: TerminalLine[];
}

export interface TuiState {
  workspaceLabel: string;
  workspaces: SavedWorkspace[];
  activeWorkspaceId: string | null;
  hello: HelloOutput | null;
  whoami: WhoAmIOutput | null;
  projects: Project[];
  categories: Category[];
  selectedIndex: number;
  tab: TuiTab;
  revealSecrets: boolean;
  /** Scroll offset from bottom for logs (0 = pinned to latest). */
  logScrollOffset: number;
  detail: SelectedAppDetail | null;
  toolchain: Toolchain | null;
  domainSettings: DomainsState | null;
  remoteAccess: RemoteAccess | null;
  modal: TuiModal;
  statusMessage: string | null;
  errorMessage: string | null;
  connected: boolean;
  loading: boolean;
  lastUpdatedAt: number | null;
}

export function createInitialTuiState(
  workspaceLabel: string,
  workspaces: SavedWorkspace[],
  activeWorkspaceId: string | null,
): TuiState {
  return {
    workspaceLabel,
    workspaces,
    activeWorkspaceId,
    hello: null,
    whoami: null,
    projects: [],
    categories: [],
    selectedIndex: 0,
    tab: "overview",
    revealSecrets: false,
    logScrollOffset: 0,
    detail: null,
    toolchain: null,
    domainSettings: null,
    remoteAccess: null,
    modal: { kind: "none" },
    statusMessage: "Loading workspace...",
    errorMessage: null,
    connected: false,
    loading: true,
    lastUpdatedAt: null,
  };
}

export function selectedProject(state: TuiState): { project: Project; service: Service } | null {
  if (state.projects.length === 0) return null;
  const idx = Math.max(0, Math.min(state.selectedIndex, state.projects.length - 1));
  const project = state.projects[idx];
  const service = project?.services[0];
  if (!project || !service) return null;
  return { project, service };
}

export function nextTab(current: TuiTab, delta: 1 | -1): TuiTab {
  const idx = TUI_TABS.findIndex((t) => t.id === current);
  const next = (idx + delta + TUI_TABS.length) % TUI_TABS.length;
  return TUI_TABS[next]!.id;
}
