// State kept by key outside its component: a composer's draft survives its window moving to another side (a remount)
// or closing and opening again. Gone on a reload; an empty value isn't kept.

import { useCallback, useState, type SetStateAction } from 'react';

const kept = new Map<string, unknown>();
const isEmpty = (v: unknown) => v === '' || v === undefined || (Array.isArray(v) && v.length === 0);

export function useKept<T>(key: string, empty: T): [T, (v: SetStateAction<T>) => void] {
  const read = (k: string) => (kept.has(k) ? (kept.get(k) as T) : empty);
  const [state, setState] = useState(() => ({ key, value: read(key) }));
  const value = state.key === key ? state.value : read(key);
  const set = useCallback(
    (v: SetStateAction<T>) =>
      setState((s) => {
        const before = s.key === key ? s.value : read(key);
        const next = typeof v === 'function' ? (v as (p: T) => T)(before) : v;
        if (isEmpty(next)) kept.delete(key);
        else kept.set(key, next);
        return { key, value: next };
      }),
    [key], // eslint-disable-line react-hooks/exhaustive-deps
  );
  return [value, set];
}
