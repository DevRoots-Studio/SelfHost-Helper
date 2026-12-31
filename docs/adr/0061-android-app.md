# ADR-0061: The Android app is the same interface in a Capacitor shell, a client only

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

People want to look after their apps from a phone: see what broke, restart it, read its output. With engine tunnels and web invite links (ADR-0060) an engine can be reached from any network, so what's missing is an app.

It has to join a workspace with an invite link like any other device. It never hosts apps: a phone sleeps, changes networks and kills background programs, so there's no engine on it.

Two things the desktop client does can't be done by a web page alone:

- engines joined directly use a self-signed certificate that clients pin by its public key (ADR-0010), and a page can't pin;
- refresh tokens belong in the system's keychain, not in web storage.

## Decision

1. **`apps/mobile` is a Capacitor 9 shell around `client-ui`.** The app ships the built interface and serves it from its own origin (`https://localhost`) under the desktop app's content security policy. Nothing is loaded from the internet, and an engine never serves the interface.
2. **The connection broker is shared.** What the Electron main process used to own (sessions, single-flight refresh, event streams, joining) moved to `@selfhost/client-sdk/broker-host`. The desktop app gives it a pipe, Node's HTTPS and the OS keychain; the phone gives it the two plugins below. The page talks to it over the same `MessagePort` contract, so `client-ui` has one code path.
3. **Three small native plugins**, in Java, in the app itself:
   - `http`: OkHttp, TLS 1.2 or newer. With a fingerprint in the invite it accepts only that public key; without one, only certificates the system trusts. Bodies are streamed, for events and uploads.
   - `storage`: the saved workspaces as one file sealed with AES-GCM by a key that never leaves the Android Keystore. The app opts out of backups: a restored file couldn't be opened anyway.
   - `device`: the phone's name, pasting, "Save to", and network changes.
4. **It joins with an invite link only**: a tapped `selfhost://join` link, or either form of link pasted. The web link opens the engine's join page, whose button opens the app. (An `https://` link can't open the app by itself: Android verifies such links against domains named in the app, and every owner has their own.)
5. **A phone layout, not a smaller window.** Under 600 dp wide, screens stack with a back button, dialogs are sheets, settings are pages and targets are at least 44 px. It's switched by `data-touch` and `data-phone` on `<html>` (the `touch:` and `phone:` variants), which computers never set, so the desktop look can't change by accident. Tablets keep the sidebar. The layout has to fit a screen 320 dp wide.
6. **The system's text size scales the whole interface, not only the words.** WebView enlarges text and leaves the boxes around it as they are, so at a larger text or display size words outgrew their buttons and rows. The app turns that off and hands the size to the page, which multiplies its root size by it: text, buttons and spacing grow together. It stops where the screen would have less than 320 dp left for the layout; the text size in Settings → Appearance goes further.
7. **The local network is asked for when it's needed.** Since Android 17 an app must ask before it reaches addresses on the phone's own network. Engines on public addresses never cause that question; the first direct one does.
8. **Distribution is a signed APK for now.** The signing key stays out of the repository. Releases without it build unsigned.

## Alternatives considered

- **React Native or Kotlin:** a second interface to write and keep in step with every feature, for a client whose screens are lists, forms, a console and a code editor that already exist.
- **A web app served by the engine:** no pinning for direct engines, tokens in web storage, and the engine would have to serve and version an interface (ADR-0022 keeps them apart).
- **A plain WebView activity without Capacitor:** possible, but the bridge, system bars, back button and lifecycle would be ours to maintain across WebView versions.

## Consequences

- **Positive:** one interface and one broker for computers and phones. Every feature is on the phone the day it's built. The app is about 3 MB.
- **Negative / costs:**
  - The broker runs in the page, so access tokens are in the same memory as the interface, unlike on the desktop, where only the main process holds them. The strict policy (no remote scripts, no inline ones but our own by hash) is what protects them.
  - New screens need a look at phone size too, at 320 dp.
  - Android 8 or newer, with a reasonably current WebView.
- **Follow-ups:** notifications when an app crashes (they need a push service, or a foreground service that costs battery), scanning an invite's QR code, publishing with releases, iOS.
