// Icon tiles (per browser, Personalize): light in both themes, so every brand logo shows, or the theme's shape colour.
// Applied as a data attribute on <html> (markdown.css).

import { useSyncExternalStore } from 'react';

export const ICON_TILES = [
  { id: 'light', label: 'Light' },
  { id: 'theme', label: 'Match theme' },
] as const;
export type IconTiles = (typeof ICON_TILES)[number]['id'];

const KEY = 'lanka.iconTiles';
const listeners = new Set<() => void>();

export const iconTiles = (): IconTiles => (localStorage.getItem(KEY) === 'theme' ? 'theme' : 'light');

function apply(tiles: IconTiles) {
  if (tiles === 'theme') document.documentElement.dataset.iconTiles = 'theme';
  else delete document.documentElement.dataset.iconTiles;
}

if (typeof document !== 'undefined') apply(iconTiles());

export function setIconTiles(tiles: IconTiles) {
  localStorage.setItem(KEY, tiles);
  apply(tiles);
  listeners.forEach((l) => l());
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const useIconTiles = () => useSyncExternalStore(subscribe, iconTiles, (): IconTiles => 'light');
