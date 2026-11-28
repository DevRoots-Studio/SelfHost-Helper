import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// SPA mode: static output loaded by the Electron client through its app:// protocol (ADR-0022).
// The daemon is the backend; this UI has no server of its own. The React Compiler memoises
// components and hooks so nothing re-renders without need (ADR-0035).
export default defineConfig({
  plugins: [
    tailwindcss(),
    tanstackStart({ spa: { enabled: true } }),
    viteReact(),
    babel({ presets: [reactCompilerPreset()] }),
  ],
});
