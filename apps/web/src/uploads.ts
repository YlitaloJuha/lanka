// Uploads in flight, with progress, for the small "Uploading…" note every upload shows (UploadsNote in App).

import { useSyncExternalStore } from 'react';

export interface Upload {
  id: number;
  name: string;
  loaded: number;
  total: number;
}

let list: Upload[] = [];
let next = 1;
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};

export function track(name: string): { progress(loaded: number, total: number): void; done(): void } {
  const id = next++;
  list = [...list, { id, name, loaded: 0, total: 0 }];
  emit();
  return {
    progress(loaded, total) {
      list = list.map((u) => (u.id === id ? { ...u, loaded, total } : u));
      emit();
    },
    done() {
      list = list.filter((u) => u.id !== id);
      emit();
    },
  };
}

export function useUploads(): Upload[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => list,
  );
}
