/**
 * What the client expects around it, made still and offline. Imported before any client module.
 *
 * - The clock never moves: "2 hours ago" and "Up for" read the same on every render.
 * - The desktop bridge is there but never answers, so nothing is ever fetched. The screens show
 *   only what the scenes seed (ui/app-stage.tsx).
 */
export const NOW = new Date(2026, 11, 15, 10, 24, 0).getTime();

Date.now = () => NOW;

window.selfhost = {
  platform: "linux",
  requestBrokerPort: () => {},
  pickFolder: () => Promise.resolve(null),
  setTheme: () => {},
};
