import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Social previews need a full address for their image. Vercel says at build time where the site
// will live; anywhere else the image stays relative.
const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;

// A static site: every route is prerendered to HTML at build time, so Vercel only serves files
// from dist/client (see vercel.json). There is no server at runtime.
export default defineConfig({
  define: { __SITE_ORIGIN__: JSON.stringify(host ? `https://${host}` : "") },
  server: { fs: { allow: [".", "../../node_modules"] } },
  plugins: [
    tanstackStart({
      prerender: { enabled: true, crawlLinks: false, failOnError: true },
    }),
    viteReact(),
  ],
});
