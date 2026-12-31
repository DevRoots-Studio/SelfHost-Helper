import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.selfhosthelper.app",
  appName: "SelfHost Helper",
  webDir: "dist/www",
  // Its log prints every plugin call, and those carry tokens.
  loggingBehavior: "none",
  plugins: {
    // The page draws behind the system bars and pads itself (client-ui's phone layout).
    SystemBars: { insetsHandling: "css", initialViewportFitValueHint: "cover" },
  },
};

export default config;
