import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { HouseIcon, PanelLeftIcon, PlusIcon, SettingsIcon } from "lucide-react";
import { Suspense, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Button, Skeleton, Tooltip } from "../../components/ui";
import { cn } from "../../lib/cn";
import { isMobileApp, usePhone } from "../../lib/device/phone";
import { isMac, TRAFFIC_LIGHTS_INSET } from "../../lib/platform";
import { useMediaQuery } from "../../lib/use-media-query";
import { AddAppDialog } from "../projects/add-app/add-app-dialog";
import { AppSettingsDialog } from "../projects/app-settings/app-settings-dialog";
import { openAddApp } from "../projects/add-app/add-app-state";
import { SettingsDialog } from "../settings/settings-dialog";
import { openSettings } from "../settings/settings-state";
import { useLiveEvents } from "../workspace/live-events";
import { useMe } from "../workspace/use-me";
import { PhoneShell } from "./phone/phone-shell";
import { SidebarApps } from "./sidebar-apps";
import { sidebarOpenAtom, toggleSidebar } from "./sidebar-state";
import { WorkspaceSwitcher } from "./workspace-switcher";
import { FirstRunGuide, useNeedsGuide } from "../onboarding/first-run-guide";
import { PhoneAppNotice } from "../phone-app/phone-app-notice";
import { useV0Offer, V0ImportDialog } from "../v0-import/v0-import-dialog";

/** Space the OS window controls take on the right (Windows/Linux overlay). */
const controlsInset: CSSProperties = {
  paddingRight:
    "calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw) + 0.5rem)",
};

const nav =
  "flex h-7 items-center gap-2 rounded-md px-2 text-sm text-sidebar-foreground outline-none transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4 [&_svg]:text-sidebar-muted-foreground";
const navActive = {
  className: "bg-sidebar-row-active font-medium shadow-xs/5 hover:bg-sidebar-row-active",
};

/**
 * A workspace open in the window: the layout for this device, the pop-ups any page can open, and
 * the live events that keep it all current.
 */
export function AppShell({
  connectionId,
  children,
}: {
  connectionId: string;
  children: ReactNode;
}) {
  const Shell = usePhone() ? PhoneShell : DesktopShell;
  useLiveEvents(connectionId);
  return (
    <>
      <Shell connectionId={connectionId}>{children}</Shell>
      <Suspense fallback={null}>
        <SettingsDialog connectionId={connectionId} />
        <AddAppDialog connectionId={connectionId} />
        <AppSettingsDialog connectionId={connectionId} />
        <Welcome connectionId={connectionId} />
      </Suspense>
    </>
  );
}

/**
 * The workspace window (V0 layout, T3 Code look): a sidebar with the workspace switcher, Home and
 * the apps; a main column with the title bar and the page. Both stay mounted while navigating;
 * only `children` (the route outlet) changes.
 */
function DesktopShell({ connectionId, children }: { connectionId: string; children: ReactNode }) {
  const pinned = useAtomValue(sidebarOpenAtom);
  // From the keyboard the sidebar just goes; from the button it slides, showing where it went.
  const [instant, setInstant] = useState(false);
  // In a narrow window (the smallest one at 200% zoom is 430 CSS px) the sidebar is an overlay
  // that starts closed, so the page keeps its width. The wide window's choice is left alone (F4).
  const narrow = useMediaQuery("(max-width: 639.98px)");
  const [overlay, setOverlay] = useState(false);
  const open = narrow ? overlay : pinned;
  const toggle = narrow ? () => setOverlay((o) => !o) : toggleSidebar;
  const toggleButton = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const closeOverlay = () => {
    setOverlay(false);
    toggleButton.current?.focus();
  };
  const mac = isMac();

  // Opening the overlay moves focus into it.
  useEffect(() => {
    if (narrow && overlay) sidebar.current?.querySelector<HTMLElement>("a, button")?.focus();
  }, [narrow, overlay]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key === "b") {
        event.preventDefault();
        setInstant(true);
        toggle();
      } else if (key === "n") {
        event.preventDefault();
        openAddApp();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      {narrow && overlay && (
        <div aria-hidden="true" className="fixed inset-0 z-30 bg-black/24" onClick={closeOverlay} />
      )}
      <aside
        ref={sidebar}
        aria-label="Sidebar"
        data-instant={instant || undefined}
        className={cn(
          "flex w-(--sidebar-width) shrink-0 flex-col border-r border-sidebar-border bg-sidebar transition-[margin] duration-200 ease-drawer data-instant:transition-none motion-reduce:transition-none",
          narrow && "fixed inset-y-0 start-0 z-40 shadow-xl",
          !open && "-ml-(--sidebar-width)",
        )}
        inert={!open}
        onKeyDown={(e) => narrow && e.key === "Escape" && closeOverlay()}
        onClick={(e) => {
          // Choosing a place closes the overlay; the page is what the user wanted to see.
          if (narrow && (e.target as HTMLElement).closest("a")) setOverlay(false);
        }}
      >
        <div
          className="app-drag flex h-(--titlebar-height) shrink-0 items-center gap-1 px-2"
          style={mac ? { paddingLeft: TRAFFIC_LIGHTS_INSET } : undefined}
        >
          <Suspense fallback={<SwitcherSkeleton />}>
            <WorkspaceSwitcher connectionId={connectionId} />
          </Suspense>
        </div>
        <nav className="flex flex-col gap-0.5 px-2 pt-1 pb-3">
          <Link
            to="/w/$connectionId"
            params={{ connectionId }}
            activeOptions={{ exact: true }}
            className={nav}
            activeProps={navActive}
          >
            <HouseIcon />
            Home
          </Link>
          {/* Its row is kept while permissions load, so the apps below don't drop a row. */}
          <Suspense fallback={<div aria-hidden="true" className="h-7" />}>
            <NewAppLink connectionId={connectionId} />
          </Suspense>
        </nav>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          <Suspense fallback={<SidebarSkeleton />}>
            <SidebarApps connectionId={connectionId} />
          </Suspense>
        </div>
        <div className="border-t border-sidebar-border p-2">
          <button type="button" className={cn(nav, "w-full")} onClick={() => openSettings()}>
            <SettingsIcon />
            <span className="flex-1 text-start">Settings</span>
            <kbd className="font-sans text-2xs text-sidebar-muted-foreground">
              {mac ? "⌘," : "Ctrl+,"}
            </kbd>
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header
          className="app-drag flex h-(--titlebar-height) shrink-0 items-center gap-2 px-2"
          style={{
            ...controlsInset,
            ...(mac && (!open || narrow) ? { paddingLeft: TRAFFIC_LIGHTS_INSET } : {}),
          }}
        >
          <Tooltip
            content={`${open ? "Hide" : "Show"} sidebar (${mac ? "⌘" : "Ctrl+"}B)`}
            side="bottom"
          >
            <Button
              ref={toggleButton}
              variant="ghost-muted"
              size="icon-sm"
              className="app-no-drag"
              onClick={() => {
                setInstant(false);
                toggle();
              }}
              aria-label="Toggle sidebar"
              aria-expanded={open}
            >
              <PanelLeftIcon />
            </Button>
          </Tooltip>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}

/**
 * People coming from v0 bring their apps over first; everyone else gets the first-run guide. Who
 * has that behind them hears about the phone app, once.
 */
function Welcome({ connectionId }: { connectionId: string }) {
  const v0 = useV0Offer(connectionId);
  const guide = useNeedsGuide(connectionId);
  // The mobile app joins a workspace that's already set up, away from its computer.
  if (isMobileApp()) return null;
  if (v0) return <V0ImportDialog connectionId={connectionId} />;
  return guide ? <FirstRunGuide connectionId={connectionId} /> : <PhoneAppNotice />;
}

function NewAppLink({ connectionId }: { connectionId: string }) {
  const { can } = useMe(connectionId);
  if (!can("PROJECT_CREATE")) return null;
  return (
    <button type="button" className={cn(nav, "w-full")} onClick={openAddApp}>
      <PlusIcon />
      New app
    </button>
  );
}

/** The workspace switcher's row: logo, name. */
function SwitcherSkeleton() {
  return (
    <div className="flex h-8 min-w-0 flex-1 items-center gap-2 px-1.5">
      <Skeleton className="size-5 shrink-0" />
      <Skeleton className="h-3.5 w-28" />
    </div>
  );
}

/** The "Apps" heading and a few rows, at the real row height (h-7). */
function SidebarSkeleton() {
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex h-7 items-center ps-2">
        <Skeleton className="h-3 w-10" />
      </div>
      {["w-24", "w-32", "w-20", "w-28"].map((w) => (
        <div key={w} className="flex h-7 items-center gap-2 px-2">
          <Skeleton className="size-4 shrink-0" />
          <Skeleton className={`h-3.5 ${w}`} />
        </div>
      ))}
    </div>
  );
}
