/**
 * The mobile app's shell (ADR-0061). It runs in the WebView before the interface
 * (apps/client-ui), hosts the connection broker, and offers the page `window.selfhost`, as
 * Electron's preload does on computers.
 */
import { App } from "@capacitor/app";
import { SystemBars, SystemBarsStyle } from "@capacitor/core";
import { BROKER_PORT_MESSAGE, type ClientBridge } from "@selfhost/client-sdk";
import { InviteLinkInbox } from "@selfhost/client-sdk/broker-host";
import { createPhoneBroker } from "./broker/setup.js";
import { Device, saveFile } from "./device/device.js";
import { pageShown } from "./device/shown.js";
import { WakeWatch } from "./device/wake.js";

const phone = Device.info()
  .then(({ name }) => name)
  .catch(() => "Android phone")
  .then(createPhoneBroker);

// Tapped selfhost://join links: the page takes them from here.
const invites = new InviteLinkInbox();
const launched = App.getLaunchUrl().then((launch) => void invites.offer(launch?.url));
void App.addListener("appUrlOpen", ({ url }) => void invites.offer(url));

const watch = new WakeWatch(() => void phone.then(({ broker }) => broker.wake()));
void App.addListener("appStateChange", ({ isActive }) => watch.activeChanged(isActive));
void Device.addListener("networkChange", () => watch.networkChanged());
// The page fits itself to the window again, with the new text size.
void Device.addListener("textScaleChange", () => window.dispatchEvent(new Event("resize")));

let goBack: (() => boolean) | undefined;
void App.addListener("backButton", () => {
  if (!goBack?.()) void App.minimizeApp();
});

const BAR_STYLE = {
  light: SystemBarsStyle.Light,
  dark: SystemBarsStyle.Dark,
  system: SystemBarsStyle.Default,
};

const bridge: ClientBridge = {
  platform: "android",
  requestBrokerPort: () => {
    void phone.then(({ handler }) => {
      const { port1, port2 } = new MessageChannel();
      handler.upgrade(port1);
      port1.start();
      window.postMessage(BROKER_PORT_MESSAGE, window.location.origin, [port2]);
      void pageShown().then(() => Device.ready());
    });
  },
  pickFolder: () => Promise.resolve(null),
  setTheme: (preference) => void SystemBars.setStyle({ style: BAR_STYLE[preference] }),
  takeInviteLink: () => launched.then(() => invites.take()),
  onInviteLink: (listener) => invites.onOffer(listener),
  appVersion: () => App.getInfo().then(({ version }) => version),
  textScale: () => window.SelfHostText?.scale() ?? 1,
  readClipboard: () => Device.readClipboard().then(({ text }) => text),
  saveFile: (file, name) => saveFile(file, name),
  onBack: (listener) => {
    goBack = listener;
  },
};

window.selfhost = bridge;

declare global {
  interface Window {
    selfhost?: ClientBridge;
    /** The system's text size, there before the page is (DevicePlugin.java). */
    SelfHostText?: { scale(): number };
  }
}
