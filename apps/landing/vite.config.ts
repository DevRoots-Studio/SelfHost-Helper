import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// A static site: every route is prerendered to HTML at build time, so Vercel only serves files
// from dist/client (see vercel.json). There is no server at runtime.
export default defineConfig({
  // The dev server may be shared through a tunnel: it hands out this app and the installed
  // packages, never the rest of the repository.
  server: { fs: { allow: [".", "../../node_modules"] } },
  plugins: [
    tailwindcss(),
    tanstackStart({
      prerender: { enabled: true, crawlLinks: true, failOnError: true },
    }),
    viteReact(),
  ],
});
