import { Link, Outlet } from "@tanstack/react-router";
import {
  ActivityIcon,
  InfoIcon,
  MonitorSmartphoneIcon,
  PaletteIcon,
  ShieldIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react";
import { Suspense, type ReactNode } from "react";
import { Skeleton } from "../../components/ui";

type SettingsPath =
  | "/w/$connectionId/settings/appearance"
  | "/w/$connectionId/settings/members"
  | "/w/$connectionId/settings/roles"
  | "/w/$connectionId/settings/devices"
  | "/w/$connectionId/settings/activity"
  | "/w/$connectionId/settings/about";

const NAV: readonly {
  title: string;
  items: readonly { to: SettingsPath; label: string; icon: LucideIcon }[];
}[] = [
  {
    title: "This device",
    items: [{ to: "/w/$connectionId/settings/appearance", label: "Appearance", icon: PaletteIcon }],
  },
  {
    title: "Workspace",
    items: [
      { to: "/w/$connectionId/settings/members", label: "Members", icon: UsersIcon },
      { to: "/w/$connectionId/settings/roles", label: "Roles", icon: ShieldIcon },
      { to: "/w/$connectionId/settings/devices", label: "Devices", icon: MonitorSmartphoneIcon },
      { to: "/w/$connectionId/settings/activity", label: "Activity", icon: ActivityIcon },
    ],
  },
  {
    title: "",
    items: [{ to: "/w/$connectionId/settings/about", label: "About", icon: InfoIcon }],
  },
];

/**
 * Settings (design: T3 Code): a section nav on the left, the section's grouped rows on the
 * right. Only the section outlet changes when moving between sections.
 */
export function SettingsLayout({ connectionId }: { connectionId: string }) {
  return (
    <div className="mx-auto flex w-full max-w-5xl gap-8 px-6 pt-4 pb-10">
      <nav
        aria-label="Settings"
        className="sticky top-4 flex w-48 shrink-0 flex-col gap-4 self-start"
      >
        <h1 className="px-2 text-lg font-semibold tracking-tight">Settings</h1>
        {NAV.map((group, i) => (
          <div key={i} className="flex flex-col gap-0.5">
            {group.title && (
              <div className="px-2 pb-1 text-xs font-medium text-muted-foreground">
                {group.title}
              </div>
            )}
            {group.items.map(({ to, label, icon: Icon }) => (
              <Link
                key={to}
                to={to}
                params={{ connectionId }}
                className="flex h-7 items-center gap-2 rounded-md px-2 text-sm text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4"
                activeProps={{ className: "bg-accent font-medium text-foreground!" }}
              >
                <Icon />
                {label}
              </Link>
            ))}
          </div>
        ))}
      </nav>
      <div className="min-w-0 flex-1">
        <Suspense
          fallback={
            <div className="flex flex-col gap-3">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-32" />
            </div>
          }
        >
          <Outlet />
        </Suspense>
      </div>
    </div>
  );
}

/** A settings page: title, short description, then its sections. */
export function SettingsPage({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold">{title}</h2>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </div>
  );
}
