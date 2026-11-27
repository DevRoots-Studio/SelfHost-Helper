/// <reference types="vite/client" />
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClientOnly, HeadContent, Outlet, Scripts, createRootRoute } from "@tanstack/react-router";
import { Suspense, useState, type ReactNode } from "react";
import appCss from "../styles.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "SelfHost Helper" },
    ],
    links: [{ rel: "stylesheet", href: appCss }],
  }),
  shellComponent: RootDocument,
  component: RootComponent,
});

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body className="bg-neutral-50 font-sans text-neutral-900 antialiased dark:bg-neutral-950 dark:text-neutral-100">
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  // One cache per window for now; per-daemon namespaces arrive with the connection broker (04-client).
  // ClientOnly: the prerendered SPA shell contains only the root layout, so routes must not take part
  // in hydration — otherwise React reports a mismatch (ADR-0022).
  const [queryClient] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={queryClient}>
      <ClientOnly fallback={null}>
        <Suspense fallback={<Loading />}>
          <Outlet />
        </Suspense>
      </ClientOnly>
    </QueryClientProvider>
  );
}

function Loading() {
  return <div className="p-8 text-sm text-neutral-500">Loading…</div>;
}
