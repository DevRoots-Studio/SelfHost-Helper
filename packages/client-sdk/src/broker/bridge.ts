/** The message that brings the page its broker port (also in apps/client/src/ipc/channels.ts). */
export const BROKER_PORT_MESSAGE = "selfhost:broker-port";

/** Mirrors UpdateState in apps/client/src/updates/updates.ts. */
export type UpdateState =
  | { kind: "unsupported" }
  | { kind: "idle"; checkedAt: number | null }
  | { kind: "checking" }
  | { kind: "available"; version: string; mode: "auto" | "manual" }
  | { kind: "downloading"; version: string; percent: number }
  | { kind: "ready"; version: string }
  | { kind: "error"; message: string; checkedAt: number | null };

/**
 * What the app around the page offers it, as `window.selfhost`: Electron's preload on computers
 * (apps/client), the shell on phones (apps/mobile, ADR-0061). Optional members are missing where
 * they make no sense, and in older apps.
 */
export interface ClientBridge {
  /** `process.platform` on computers, `android` on phones. */
  platform: string;
  requestBrokerPort(): void;
  /** Native folder picker (local daemon only); null if cancelled. */
  pickFolder(): Promise<string | null>;
  /** Mirror the theme choice to native chrome (window controls, scrollbars, status bar). */
  setTheme(preference: "light" | "dark" | "system"): void;
  /** The invite link that opened the app, once; null if none. */
  takeInviteLink?(): Promise<string | null>;
  /**
   * How large the system's text setting asks text to be (1 = normal), where the page has to follow
   * it by itself. The window gets a `resize` when it changes.
   */
  textScale?(): number;
  /** Called when another invite link opened the app. */
  onInviteLink?(listener: () => void): void;
  /** Update checks (installed builds only). */
  updates?: {
    state(): Promise<UpdateState | null>;
    check(): Promise<UpdateState | null>;
    install(): void;
    onChange(listener: (state: UpdateState) => void): void;
  };
  /** This app's own version, where the page can't tell. */
  appVersion?(): Promise<string>;
  /** Text on the clipboard, for a Paste button; null when there is none. */
  readClipboard?(): Promise<string | null>;
  /** Save a file where the person chooses, where downloads don't exist; false if they cancelled. */
  saveFile?(file: Blob, name: string): Promise<boolean>;
  /** The system's back button. Answer false when there's nowhere to go: the app is left. */
  onBack?(listener: () => boolean): void;
}
