// System notifications, shown only while Lanka isn't in front. Opt-in in a browser; on by default in the desktop app, where a
// closed window keeps running. The computer can still hide them, which a page can't see: hence the test.

import { isApp, showMe } from '../desktop.ts';

const KEY = 'lanka.desktopNotify';

export const desktopSupported = () => typeof Notification !== 'undefined';
export const desktopOn = () => {
  if (!desktopSupported() || Notification.permission !== 'granted') return false;
  const chosen = localStorage.getItem(KEY);
  return chosen === '1' || (chosen === null && isApp());
};

export async function setDesktop(on: boolean): Promise<boolean> {
  if (!desktopSupported()) return false;
  if (on && Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') return false;
  localStorage.setItem(KEY, on ? '1' : '0');
  return on;
}

/** The browser refuses them for this site: only its own settings can change that. */
export const desktopBlocked = () => desktopSupported() && Notification.permission === 'denied';

/** One now, even in front, to see that they get through. */
export function testDesktop(): boolean {
  try {
    new Notification('Lanka', { body: 'System notifications work.', icon: '/favicon-64.png', tag: 'lanka-test' });
    return true;
  } catch {
    // Chrome on Android has Notification, but only an installed app may use it
    return false;
  }
}

/** A browser tab in view counts as in front, as it always has; the app's window has to have the focus too. */
const inFront = () => !document.hidden && (!isApp() || document.hasFocus());

export function showDesktop(title: string, body: string, onClick?: () => void): void {
  if (!desktopOn() || inFront()) return;
  let n: Notification;
  try {
    n = new Notification(title, { body, icon: '/favicon-64.png', tag: `${title}|${body}` });
  } catch {
    return;
  }
  n.onclick = () => {
    window.focus();
    showMe();
    onClick?.();
    n.close();
  };
}
