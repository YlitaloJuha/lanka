import { useSyncExternalStore } from 'react';
import { pageChange } from './motion.ts';

/** What the browser's Back and Forward change, redrawn with the fade a click gets. `navigate` fades by itself. */
let shownPath: string | undefined;
let inNavigate = false;
const listeners = new Set<() => void>();
const redraw = () => listeners.forEach((l) => l());
/** A say over how Back and Forward draw a new page: true when it moves the page itself and calls `draw` when ready, so no fade is wanted. */
let popMotion: ((from: string, to: string, draw: () => void) => boolean) | undefined;
export const setPopMotion = (fn: (from: string, to: string, draw: () => void) => boolean) => {
  popMotion = fn;
};
/** Settings opens and closes at once: no fade into or out of it. */
const inSettings = (path: string) => /^\/(?:settings|hosting)(?:\/|$)/.test(path);

// Preserve the workspace underneath every page in one visit to Settings, including on Forward or reload.
const workspacePath = () => inSettings(location.pathname) ? (history.state?.workspace?.path ?? '/') as string : location.pathname;

export function closeSettings() {
  const depth = history.state?.workspace?.depth;
  if (Number.isSafeInteger(depth) && depth > 0) history.go(-depth);
  else replacePath('/');
}
const onPop = () => {
  const from = shownPath ?? '';
  const newPage = location.pathname !== shownPath;
  shownPath = location.pathname;
  if (!newPage || inNavigate || inSettings(from) || inSettings(location.pathname)) redraw();
  else if (!popMotion?.(from, location.pathname, redraw)) pageChange(redraw);
};

const subscribe = (cb: () => void) => {
  if (!listeners.size) {
    shownPath = location.pathname;
    window.addEventListener('popstate', onPop);
  }
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
    if (!listeners.size) window.removeEventListener('popstate', onPop);
  };
};

/** `still`: the caller moves the page itself, so no fade. */
export function navigate(path: string, { still = false } = {}) {
  if (location.pathname + location.search === path) return;
  const to = path.split('?')[0]!;
  const newPage = !still && to !== location.pathname && !inSettings(to) && !inSettings(location.pathname);
  // Keep the Mac arrows on Lanka pages, even across a reload and with a startup page behind them.
  const titlebar = document.documentElement.hasAttribute('data-titlebar');
  if (titlebar) history.replaceState({ ...history.state, lankaForward: true }, '');
  const previous = inSettings(location.pathname) ? history.state?.workspace : { path: location.pathname, search: location.search, depth: 0 };
  const workspace = inSettings(to) && previous ? { ...previous, depth: previous.depth + 1 } : undefined;
  history.pushState({ ...(titlebar ? { lankaBack: true } : {}), ...(workspace ? { workspace } : {}) }, '', path);
  const draw = () => {
    inNavigate = true;
    window.dispatchEvent(new PopStateEvent('popstate'));
    inNavigate = false;
  };
  if (newPage) pageChange(draw);
  else draw();
}

/** A query parameter of the current URL. */
export function useQueryParam(name: string): string | undefined {
  const search = useSyncExternalStore(subscribe, () => inSettings(location.pathname) ? history.state?.workspace?.search ?? '' : location.search);
  return new URLSearchParams(search).get(name) ?? undefined;
}

/** Drops a query parameter without a history entry. */
export const clearQueryParam = (name: string) => setQueryParam(name, undefined);

/** Sets a query parameter (undefined drops it) without a history entry. */
export function setQueryParam(name: string, value: string | undefined) {
  const url = new URL(location.href);
  if (value === undefined) url.searchParams.delete(name);
  else url.searchParams.set(name, value);
  history.replaceState(history.state, '', url.pathname + url.search);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

/** Swaps the address without a history entry (an old address that moved). */
export function replacePath(path: string) {
  history.replaceState(history.state, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function useHistoryButtons() {
  const back = useSyncExternalStore(subscribe, () => !!history.state?.lankaBack);
  const forward = useSyncExternalStore(subscribe, () => !!history.state?.lankaForward);
  return { back, forward };
}

export function usePathname(): string {
  return useSyncExternalStore(subscribe, workspacePath);
}

/** A percent-escaped part of an address, or undefined when an escape is broken (`%E0`). */
export function decodePart(s: string): string | undefined {
  try {
    return decodeURIComponent(s);
  } catch {
    return undefined;
  }
}

/** Canvas id from `/c/<id>`, or undefined. */
export function useCanvasRoute(): string | undefined {
  const path = usePathname();
  const m = /^\/c\/([^/]+)$/.exec(path);
  return m ? decodePart(m[1]!) : undefined;
}

export const canvasPath = (id: string, node?: string) => `/c/${encodeURIComponent(id)}${node ? `?node=${encodeURIComponent(node)}` : ''}`;

export type ProjectView = 'stats' | 'git' | 'features';

/** Project and view from `/p/<id>/<view>`, or undefined. */
export function useProjectRoute(): { id: string; view: ProjectView } | undefined {
  const path = usePathname();
  const m = /^\/p\/([^/]+)\/(stats|git|features)$/.exec(path);
  const id = m && decodePart(m[1]!);
  return m && id ? { id, view: m[2] as ProjectView } : undefined;
}

export const projectPath = (id: string, view: ProjectView) => `/p/${encodeURIComponent(id)}/${view}`;

/** `/settings` (its first page: '') or `/settings/<page>` (also the old `/hosting/…`); undefined elsewhere. */
export function useSettingsRoute(): string | undefined {
  const path = useSyncExternalStore(subscribe, () => location.pathname);
  const m = /^\/(?:settings|hosting)(?:\/([a-z-]+))?\/?$/.exec(path);
  return m ? (m[1] ?? '') : undefined;
}
