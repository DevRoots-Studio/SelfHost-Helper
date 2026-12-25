import { session } from "electron";

/** What the UI may use: copying text (paths, invite links, fingerprints). Nothing else. */
const ALLOWED = new Set(["clipboard-sanitized-write"]);

/**
 * Deny every browser permission (camera, microphone, location, notifications …) except the few
 * the UI uses, and only for our own origin. Without handlers Electron grants requests by default.
 * Call after the app is ready.
 */
export function lockPermissions(allowedOrigin: string): void {
  const ours = (url: string | undefined) => {
    try {
      if (!url) return false;
      const requested = new URL(url);
      const allowed = new URL(allowedOrigin);
      // Node's URL implementation reports custom schemes such as app://ui as having a
      // "null" origin even when Electron registered the scheme as standard and secure.
      return requested.protocol === allowed.protocol && requested.host === allowed.host;
    } catch {
      return false;
    }
  };
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(ALLOWED.has(permission) && ours(details.requestingUrl ?? contents?.getURL()));
  });
  session.defaultSession.setPermissionCheckHandler(
    (_contents, permission, requestingOrigin, details) =>
      ALLOWED.has(permission) && ours(details.requestingUrl ?? requestingOrigin),
  );
  // Device pickers (USB, serial, HID, Bluetooth) are never offered.
  session.defaultSession.setDevicePermissionHandler(() => false);
}
