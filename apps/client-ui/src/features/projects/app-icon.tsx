import type { Project } from "@selfhost/contracts";
import {
  BookOpenIcon,
  BotIcon,
  BoxIcon,
  CloudIcon,
  CodeIcon,
  CogIcon,
  CpuIcon,
  DatabaseIcon,
  FileCodeIcon,
  FlaskConicalIcon,
  Gamepad2Icon,
  GlobeIcon,
  HeartIcon,
  LayoutDashboardIcon,
  LeafIcon,
  MessageCircleIcon,
  MusicIcon,
  PaletteIcon,
  RocketIcon,
  ServerIcon,
  ShoppingCartIcon,
  SparklesIcon,
  TerminalIcon,
  type LucideIcon,
  ZapIcon,
} from "lucide-react";
import { cn } from "../../lib/cn";
import { colorValue } from "../../lib/palette";

/** Icons people can pick for an app. Keys are stored on the daemon: never rename one. */
export const APP_ICONS: readonly { key: string; label: string; icon: LucideIcon }[] = [
  { key: "globe", label: "Website", icon: GlobeIcon },
  { key: "file-code", label: "Static site", icon: FileCodeIcon },
  { key: "server", label: "Server", icon: ServerIcon },
  { key: "rocket", label: "Rocket", icon: RocketIcon },
  { key: "box", label: "Box", icon: BoxIcon },
  { key: "database", label: "Database", icon: DatabaseIcon },
  { key: "bot", label: "Bot", icon: BotIcon },
  { key: "dashboard", label: "Dashboard", icon: LayoutDashboardIcon },
  { key: "cart", label: "Shop", icon: ShoppingCartIcon },
  { key: "book", label: "Docs", icon: BookOpenIcon },
  { key: "chat", label: "Chat", icon: MessageCircleIcon },
  { key: "game", label: "Game", icon: Gamepad2Icon },
  { key: "music", label: "Music", icon: MusicIcon },
  { key: "code", label: "Code", icon: CodeIcon },
  { key: "terminal", label: "Terminal", icon: TerminalIcon },
  { key: "cloud", label: "Cloud", icon: CloudIcon },
  { key: "cpu", label: "Hardware", icon: CpuIcon },
  { key: "zap", label: "Fast", icon: ZapIcon },
  { key: "sparkles", label: "Sparkles", icon: SparklesIcon },
  { key: "flask", label: "Experiment", icon: FlaskConicalIcon },
  { key: "palette", label: "Design", icon: PaletteIcon },
  { key: "leaf", label: "Leaf", icon: LeafIcon },
  { key: "heart", label: "Heart", icon: HeartIcon },
  { key: "cog", label: "Worker", icon: CogIcon },
];

const byKey = new Map(APP_ICONS.map((i) => [i.key, i.icon]));

/** The icon an app shows: its chosen one, else one that fits what kind of app it is. */
export function appIconOf(project: Pick<Project, "icon" | "services">): LucideIcon {
  const chosen = project.icon ? byKey.get(project.icon) : undefined;
  if (chosen) return chosen;
  switch (project.services[0]?.kind) {
    case "static":
      return FileCodeIcon;
    case "worker":
      return CogIcon;
    case "database":
      return DatabaseIcon;
    case "api":
      return ServerIcon;
    default:
      return GlobeIcon;
  }
}

/** An app's icon in its color. A glyph only: no tile or border around it. */
export function AppIcon({
  project,
  className,
}: {
  project: Pick<Project, "icon" | "color" | "services">;
  className?: string;
}) {
  const Icon = appIconOf(project);
  return (
    <Icon
      aria-hidden
      className={cn("size-4 shrink-0", className)}
      style={{ color: colorValue(project.color, "var(--muted-foreground)") }}
    />
  );
}
