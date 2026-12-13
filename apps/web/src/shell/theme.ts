// Theme: Light, Dark, Black, or the system's. It sets `color-scheme` on <html>, which light-dark() follows. This browser's
// copy, as with the look; look-sync.ts keeps both with the account.

import { useSyncExternalStore } from 'react';
import { cleanLook, type LookChoices } from '@lanka/core';
import { whenDiagramsDrawn } from './diagramPictures.ts';
import { lookChange } from '../motion.ts';
import { applyLook, lookEdited, lookListeners, readLook, storeLook } from './look.ts';

export const THEMES = [
  { id: 'system', label: 'Sync with OS' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'black', label: 'Black' },
] as const;
export type Theme = (typeof THEMES)[number]['id'];

const KEY = 'lanka.theme';
const listeners = new Set<() => void>();
const darkQuery = typeof matchMedia === 'undefined' ? undefined : matchMedia('(prefers-color-scheme: dark)');

const stored = (): Theme => {
  const v = localStorage.getItem(KEY);
  return THEMES.some((t) => t.id === v) ? (v as Theme) : 'system';
};

/** Light or dark as shown now. */
export const isDark = () => {
  const t = stored();
  return t === 'dark' || t === 'black' || (t === 'system' && !!darkQuery?.matches);
};

/** Call once before the first render too, so nothing flashes. */
export function applyTheme(theme: Theme = stored()) {
  const root = document.documentElement;
  const dark = isDark();
  root.style.colorScheme = theme === 'system' ? '' : theme === 'black' ? 'dark' : theme;
  root.dataset.theme = dark ? 'dark' : 'light';
  if (theme === 'black') root.dataset.black = '1';
  else delete root.dataset.black;
  // The production build lowers light-dark() to these two switches (Lightning CSS), which by themselves follow only the system
  root.style.setProperty('--lightningcss-light', dark ? ' ' : 'initial');
  root.style.setProperty('--lightningcss-dark', dark ? 'initial' : ' ');
  applyLook();
}

export function setTheme(theme: Theme) {
  localStorage.setItem(KEY, theme);
  lookEdited();
  lookChange(() => {
    applyTheme(theme);
    listeners.forEach((l) => l());
  }, whenDiagramsDrawn);
}

/** What follows the account, as this browser has it now. */
export const localChoices = () => cleanLook({ ...readLook(), theme: stored() });

/** Shows a look from elsewhere, with one fade. */
export function showChoices({ theme = 'system', ...look }: LookChoices) {
  localStorage.setItem(KEY, theme);
  storeLook(look);
  lookChange(() => {
    applyTheme();
    listeners.forEach((l) => l());
    lookListeners();
  }, whenDiagramsDrawn);
}

darkQuery?.addEventListener('change', () => {
  if (stored() !== 'system') return;
  lookChange(() => {
    applyTheme();
    listeners.forEach((l) => l());
  }, whenDiagramsDrawn);
});

// A theme or look chosen in another tab
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY && e.key !== 'lanka.look') return;
    lookChange(() => {
      applyTheme();
      listeners.forEach((l) => l());
      lookListeners();
    }, whenDiagramsDrawn);
  });
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const useTheme = () => useSyncExternalStore(subscribe, stored, (): Theme => 'system');
/** True while the page shows dark: for code that draws its own colours. */
export const useDark = () => useSyncExternalStore(subscribe, isDark, () => false);
