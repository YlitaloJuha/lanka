// Start a connected CLI in a terminal on this computer.

import { useEffect, useState } from 'react';
import { SquareTerminal } from 'lucide-react';
import type { AiCli } from '@lanka/core';
import { api } from '../api.ts';
import { refreshAgents } from '../account/tokens.ts';
import { expectAgent } from './connecting.ts';
import { RunPickers } from './RunPickers.tsx';

interface Props {
  small?: boolean;
  pickModel?: boolean;
  cli?: AiCli['id'];
  connected?: AiCli[];
}

export function StartSession({ small = false, pickModel = true, cli, connected }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [loaded, setLoaded] = useState<AiCli[]>();
  const [picked, setPicked] = useState<AiCli['id']>('claude');
  useEffect(() => {
    if (cli || connected) return;
    void api.aiClis().then((r) => setLoaded(r.clis.filter((c) => c.found && c.connected)), () => setLoaded([]));
  }, [cli, connected]);
  const clis = connected ?? loaded ?? [];
  const choice = cli ?? (clis.some((c) => c.id === picked) ? picked : (clis[0]?.id ?? 'claude'));
  const start = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await api.aiSession(choice);
      if (choice === 'claude') expectAgent();
      refreshAgents();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {!cli && clis.length > 1 && (
        <select aria-label="Terminal session with" value={choice} onChange={(e) => setPicked(e.target.value as AiCli['id'])}>
          {clis.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      )}
      {pickModel && !cli && choice !== 'claude' && <RunPickers key={choice} cli={choice} up={small} />}
      <button type="button" className={`btn ${small ? 'small' : 'primary'}`} disabled={busy || (!cli && !connected && !loaded)} onClick={() => void start()}>
        <SquareTerminal size={small ? 13 : 14} aria-hidden /> Start a session in a terminal
      </button>
      {error && (
        <span className="form-error small" role="alert">
          {error}
        </span>
      )}
    </>
  );
}
