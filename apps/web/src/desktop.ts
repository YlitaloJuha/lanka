// The desktop app around this page: `lankaApp` (the app's preload) says the page sits in the app's window. An older app
// may lack a call, so every call is optional.

import { useSyncExternalStore } from 'react';

interface AppBridge {
  isApp?: boolean;
  frost?: 'mac' | 'win';
  setTheme?(theme: 'light' | 'dark' | null): void;
  showMe?(): void;
  update?: { state(): Promise<AppUpdate>; on(listener: (state: AppUpdate) => void): void; restart(): void };
}

/** The app's own update (`apps/desktop-rs`): downloading in the background, ready for a restart, or only a download where the app can't replace itself. */
export type AppUpdate = { phase: 'none' } | { phase: 'available'; version: string; url: string } | { phase: 'downloading'; version: string } | { phase: 'ready'; version: string };

/** Where people get the app. */
export const APP_DOWNLOAD = 'https://github.com/YlitaloJuha/lanka/releases/latest';

const bridge = () => (window as { lankaApp?: AppBridge }).lankaApp;

export const isApp = () => !!bridge()?.isApp;

// Match the native blur to the selected colours. Null restores the system appearance.
export function setFrostTheme(theme: 'light' | 'dark' | null) {
  const app = bridge();
  if (app?.frost) app.setTheme?.(theme);
}

/** The app's window blurs what's behind it: the frame and canvas let it through (styles.css `data-frost`); on a Mac its top strip holds the
 *  window buttons and moves the window. */
export function applyFrost() {
  if (isApp() && navigator.platform.startsWith('Win')) document.documentElement.dataset.webview2 = '';
  const frost = bridge()?.frost;
  if (frost !== 'mac' && frost !== 'win') return;
  const root = document.documentElement;
  root.dataset.frost = frost;
  if (frost !== 'mac') return;
  root.dataset.titlebar = '';
  document.body.prepend(Object.assign(document.createElement('div'), { className: 'lk-titlebar', ariaHidden: 'true' }));
}

// --- The app's update: one subscription to the app, shared by every component that shows it

const NO_UPDATE: AppUpdate = { phase: 'none' };
let update: AppUpdate = NO_UPDATE;
let subscribed = false;
const listeners = new Set<() => void>();

function setUpdate(next: AppUpdate) {
  update = next && typeof next === 'object' && 'phase' in next ? next : NO_UPDATE;
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const u = bridge()?.update;
  if (u && !subscribed) {
    subscribed = true;
    u.on(setUpdate);
    void u.state().then(setUpdate, () => {});
  }
  return () => void listeners.delete(listener);
}

/** The app's update, kept current; `none` in a browser. */
export const useAppUpdate = (): AppUpdate => useSyncExternalStore(subscribe, () => update);
/** Restart to update: the app stops its engine, installs and starts again. */
export const restartToUpdate = () => bridge()?.update?.restart();

/** The app's window, in front: after a click on a notification. */
export const showMe = () => bridge()?.showMe?.();
