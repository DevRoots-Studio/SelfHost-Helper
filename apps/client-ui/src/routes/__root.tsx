/// <reference types="vite/client" />
import { RegistryContext } from "@effect/atom-react";
import { ClientOnly, HeadContent, Outlet, Scripts, createRootRoute } from "@tanstack/react-router";
import { Suspense, type ReactNode } from "react";
import { Toaster, TooltipProvider } from "../components/ui";
import { UpdateToasts } from "../features/settings/update-toasts";
import { PhoneBehaviour } from "../features/shell/phone/phone-behaviour";
import { InviteLinkListener } from "../features/setup/invite-links";
import { DEVICE_BOOT_SCRIPT } from "../lib/device/phone";
import { appRegistry } from "../lib/state/registry";
import { THEME_BOOT_SCRIPT, ThemeController } from "../lib/theme/theme";
import appCss from "../styles/app.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: "SelfHost Helper" },
    ],
    links: [{ rel: "stylesheet", href: appCss }],
  }),
  shellComponent: RootDocument,
  component: RootComponent,
});

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Before first paint, so the window never flashes the wrong theme (hashed into the CSP). */}
        <script
          dangerouslySetInnerHTML={{ __html: `${THEME_BOOT_SCRIPT};${DEVICE_BOOT_SCRIPT}` }}
        />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  // ClientOnly: the prerendered SPA shell contains only the root layout, so routes must not take
  // part in hydration — otherwise React reports a mismatch (ADR-0022).
  return (
    <RegistryContext value={appRegistry}>
      <TooltipProvider delay={400}>
        <ClientOnly fallback={null}>
          <ThemeController />
          <InviteLinkListener />
          <PhoneBehaviour />
          <Toaster />
          <UpdateToasts />
          <Suspense fallback={null}>
            <Outlet />
          </Suspense>
        </ClientOnly>
      </TooltipProvider>
    </RegistryContext>
  );
}
