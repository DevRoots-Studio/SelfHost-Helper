/// <reference types="vite/client" />
import { HeadContent, Outlet, Scripts, createRootRoute } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { SITE } from "../content/site";
import { asset } from "../lib/asset";
import appCss from "../styles/app.css?url";

/** Where the built site will live, or "" when the build doesn't know (vite.config.ts). */
declare const __SITE_ORIGIN__: string;

// Marks the page as scripted before first paint, so elements that animate in start hidden
// (styles/app.css) instead of flashing at their final place. Without JS everything just shows,
// and it does too if the bundle (lib/motion.ts) hasn't arrived after a few seconds.
const JS_FLAG = `(function(d){d.classList.add("js");setTimeout(function(){d.dataset.motion||d.classList.remove("js")},5000)})(document.documentElement)`;

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: SITE.title },
      { name: "description", content: SITE.description },
      { name: "theme-color", content: "#000000" },
      { property: "og:title", content: SITE.title },
      { property: "og:description", content: SITE.description },
      { property: "og:type", content: "website" },
      { property: "og:image", content: `${__SITE_ORIGIN__}${asset("shots/overview.png")}` },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", type: "image/svg+xml", href: asset("favicon.svg") },
      { rel: "apple-touch-icon", href: asset("icon.png") },
    ],
  }),
  shellComponent: RootDocument,
  component: Outlet,
});

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: JS_FLAG }} />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}
