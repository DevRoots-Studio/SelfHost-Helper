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
      return !!url && new URL(url).origin === allowedOrigin;
    } catch {
      return false;
    }
  };
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(ALLOWED.has(permission) && ours(details.requestingUrl ?? contents?.getURL()));
  });
  session.defaultSession.setPermissionCheckHandler(
    (_contents, permission, requestingOrigin) => ALLOWED.has(permission) && ours(requestingOrigin),
  );
  // Device pickers (USB, serial, HID, Bluetooth) are never offered.
  session.defaultSession.setDevicePermissionHandler(() => false);
}
