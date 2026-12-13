// Everyone who can open a canvas (owners and mentions pick from them), kept for a minute or until the list changes (a share comes that way).

import { useEffect, useState } from 'react';
import type { Person } from '@lanka/core';
import { api } from '../api.ts';
import { onHint } from '../data/me.ts';

const KEEP_MS = 60_000;
const cache = new Map<string, { at: number; people: Promise<Person[]> }>();
/** Lists on screen, asked again when the list changes, so an open picker takes in someone just shared with. */
const onScreen = new Set<() => void>();
let listening = false;

export function useCanvasPeople(canvasId: string, enabled = true): Person[] {
  const [people, setPeople] = useState<Person[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let asked = 0;
    if (!listening) {
      listening = true;
      onHint('library', () => {
        cache.clear();
        for (const load of onScreen) load();
      });
    }
    const load = () => {
      let hit = cache.get(canvasId);
      if (!hit || Date.now() - hit.at > KEEP_MS) {
        hit = { at: Date.now(), people: api.canvasPeople(canvasId).then((r) => r.people, () => (cache.delete(canvasId), [])) };
        cache.set(canvasId, hit);
      }
      const mine = ++asked;
      void hit.people.then((list) => {
        // Only the latest answer; most changes leave this list as it was
        if (live && mine === asked) setPeople((was) => (JSON.stringify(was) === JSON.stringify(list) ? was : list));
      });
    };
    load();
    onScreen.add(load);
    return () => {
      live = false;
      onScreen.delete(load);
    };
  }, [canvasId, enabled]);
  return people;
}
