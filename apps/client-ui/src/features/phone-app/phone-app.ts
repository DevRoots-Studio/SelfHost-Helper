import { persisted } from "../../lib/state/persisted";
import { appRegistry } from "../../lib/state/registry";

/**
 * The newest Android app, as a file with the same name in every release, so the link (and the QR
 * code made from it) never goes out of date. docs/status.md, "To release", keeps it there.
 */
export const PHONE_APP_URL =
  "https://github.com/DevRoots-Studio/SelfHost-Helper/releases/latest/download/SelfHost-Helper-android.apk";

/** Whether this computer's user has answered the notice about the phone app; it shows until then. */
export const phoneAppSeenAtom = persisted<boolean>("phone-app-seen", false, (raw) =>
  typeof raw === "boolean" ? raw : undefined,
);

export const markPhoneAppSeen = () => appRegistry.set(phoneAppSeenAtom, true);
