import { Button } from "@app/components/ui";
import { SidebarApps } from "@app/features/shell/sidebar-apps";
import { WorkspaceSwitcher } from "@app/features/shell/workspace-switcher";
import { cn } from "@app/lib/cn";
import { Link } from "@tanstack/react-router";
import { HouseIcon, PanelLeftIcon, PlusIcon, SettingsIcon } from "lucide-react";
import type { ReactNode } from "react";

const nav =
  "flex h-7 items-center gap-2 rounded-md px-2 text-sm text-sidebar-foreground [&_svg]:size-4 [&_svg]:text-sidebar-muted-foreground";

/**
 * The client's window around a page. Its own AppShell opens live events, dialogs and shortcuts and
 * is as tall as the screen, so this is that layout alone, with the real switcher and app list.
 */
export function Shell({ connectionId, children }: { connectionId: string; children: ReactNode }) {
  return (
    <div className="flex h-full overflow-hidden bg-background">
      <aside className="flex w-(--sidebar-width) shrink-0 flex-col border-r border-sidebar-border bg-sidebar">
        <div className="flex h-(--titlebar-height) shrink-0 items-center gap-1 px-2">
          <WorkspaceSwitcher connectionId={connectionId} />
        </div>
        <nav className="flex flex-col gap-0.5 px-2 pt-1 pb-3">
          <Link
            to="/w/$connectionId"
            params={{ connectionId }}
            activeOptions={{ exact: true }}
            className={nav}
            activeProps={{ className: "bg-sidebar-row-active font-medium shadow-xs/5" }}
          >
            <HouseIcon />
            Home
          </Link>
          <span className={nav}>
            <PlusIcon />
            New app
          </span>
        </nav>
        <div className="min-h-0 flex-1 overflow-hidden px-2 pb-3">
          <SidebarApps connectionId={connectionId} />
        </div>
        <div className="border-t border-sidebar-border p-2">
          <span className={cn(nav, "w-full")}>
            <SettingsIcon />
            <span className="flex-1 text-start">Settings</span>
            <kbd className="font-sans text-2xs text-sidebar-muted-foreground">Ctrl+,</kbd>
          </span>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-(--titlebar-height) shrink-0 items-center gap-2 px-2">
          <Button variant="ghost-muted" size="icon-sm" aria-label="Toggle sidebar">
            <PanelLeftIcon />
          </Button>
        </header>
        <main className="min-h-0 flex-1 overflow-hidden">{children}</main>
      </div>
    </div>
  );
}
