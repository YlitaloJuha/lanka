// Settings → Backups: Rebuild indexes.

import { useState } from 'react';
import { DatabaseZap } from 'lucide-react';
import { api } from '../api.ts';
import { announce } from '../ui/announce.ts';
import { Loading } from '../ui/Throbber.tsx';

/** Settings → Rebuild indexes: index.sqlite (search, Tasks, lenses) is deleted and read again from the canvases. */
export function RebuildIndexesSection() {
  const [state, setState] = useState<{ busy?: boolean; done?: number; error?: string }>({});
  const rebuild = async () => {
    setState({ busy: true });
    try {
      const { canvases } = await api.rebuildIndexes();
      setState({ done: canvases });
      announce(`Indexes rebuilt from ${canvases === 1 ? '1 canvas' : `${canvases} canvases`}`);
    } catch (err) {
      setState({ error: (err as Error).message });
    }
  };
  return (
    <section className="h-card">
      <header>
        <h2>Indexes</h2>
        <p className="muted">Search and Tasks read from an index Lanka builds from your canvases. If they look wrong or out of date, rebuild it: nothing in your canvases or history changes.</p>
      </header>
      <footer>
        {state.error && (
          <span className="form-error" role="alert">
            {state.error}
          </span>
        )}
        {state.done !== undefined && <span className="h-saved">Rebuilt from {state.done === 1 ? '1 canvas' : `${state.done} canvases`}</span>}
        {state.busy && <Loading label="Rebuilding…" />}
        <button type="button" className="btn" disabled={state.busy} onClick={() => void rebuild()}>
          <DatabaseZap size={14} /> Rebuild indexes
        </button>
      </footer>
    </section>
  );
}
