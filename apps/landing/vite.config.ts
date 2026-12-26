import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Social previews need a full address for their image; Vercel says at build time where that is.
const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;

// A static site: every route is prerendered to HTML at build time. It is published inside the main
// page's site, under /show (`build:site` in apps/landing-simple sets SITE_BASE); on its own it
// lives at the root. There is no server at runtime.
export default defineConfig({
  base: process.env.SITE_BASE ?? "/",
  define: { __SITE_ORIGIN__: JSON.stringify(host ? `https://${host}` : "") },
  // The dev server may be shared through a tunnel: it hands out this app and the installed
  // packages, never the rest of the repository.
  server: { fs: { allow: [".", "../../node_modules"] } },
  plugins: [
    tailwindcss(),
    tanstackStart({
      prerender: { enabled: true, crawlLinks: false, failOnError: true },
    }),
    viteReact(),
  ],
});
