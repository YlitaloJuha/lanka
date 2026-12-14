// Connect Claude Code's plugin or Codex CLI's MCP server.

import { useCallback, useEffect, useState } from 'react';
import { Check, Plug, Unplug } from 'lucide-react';
import type { AiCli, ClaudeLocalInfo } from '@lanka/core';
import { api } from '../api.ts';
import { announce } from '../ui/announce.ts';
import { refreshAgents, useAgents } from '../account/tokens.ts';
import { expectAgent, TROUBLE } from './connecting.ts';
import { StartSession } from './StartSession.tsx';
import { RunControls } from './RunPickers.tsx';
import { Loading } from '../ui/Throbber.tsx';

const INSTALL: Record<AiCli['id'], string> = {
  claude: 'Install it from claude.com/claude-code',
  codex: 'Install it with npm i -g @openai/codex',
};

export function ConnectAi() {
  const { agents } = useAgents(true);
  const codex = agents?.find((a) => a.cli === 'codex');
  const codexState = codex?.listening ? 'Listening' : codex?.running ? 'Answering' : codex?.trouble ? 'Needs attention' : 'Configured';
  const [clis, setClis] = useState<AiCli[]>();
  const [claude, setClaude] = useState<ClaudeLocalInfo>();
  const [steps, setSteps] = useState<{ id: AiCli['id']; lines: string[] }>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<AiCli['id']>();
  const load = useCallback(() => {
    api.aiClis().then((r) => setClis(r.clis), (e: Error) => setError(e.message));
    api.claudeLocal().then(setClaude, () => {});
  }, []);
  useEffect(load, [load]);

  const run = async (c: AiCli, connect: boolean) => {
    setBusy(c.id);
    setError(undefined);
    try {
      const r = await (connect ? api.aiConnect(c.id) : api.aiDisconnect(c.id));
      setSteps({ id: c.id, lines: r.steps });
      if (connect && c.id === 'claude') expectAgent();
      announce(`${c.name} is ${!connect ? 'disconnected' : c.id === 'codex' ? 'configured' : 'connected'}`);
      refreshAgents();
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };
  const desktop = async () => {
    setError(undefined);
    try {
      await api.claudeLocalDesktop();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!clis) return error ? <p className="form-error small" role="alert">{error}</p> : <p className="muted small"><Loading /></p>;
  const connected = clis.filter((c) => c.found && c.connected);
  return (
    <div className="claude-setup claude-local">
      <p className="muted small">Connect the AI you use. Keep Lanka open while you use its tools.</p>
      <ul className="ai-clis">
        {clis.map((c) => (
          <li key={c.id} className="ai-cli">
            <div className="ai-cli-head">
              <b>{c.name}</b>
              <span className={`ai-cli-state small${c.found ? '' : ' muted'}`}>{!c.found ? 'Not found on this computer' : !c.connected ? 'Found' : c.id === 'codex' ? codexState : 'Connected'}</span>
              {c.found && (
                <button
                  type="button"
                  className={`btn small${c.connected ? '' : ' primary'}`}
                  data-intent={c.connected ? undefined : 'join'}
                  disabled={busy === c.id}
                  aria-label={`${c.connected ? 'Disconnect' : 'Connect'} ${c.name}`}
                  onClick={() => void run(c, !c.connected)}
                >
                  {c.connected ? <Unplug size={13} aria-hidden /> : <Plug size={13} aria-hidden />} {busy === c.id ? 'Working…' : c.connected ? 'Disconnect' : 'Connect'}
                </button>
              )}
            </div>
            {c.found ? (
              <p className="muted small">
                {c.elsewhere ? `${c.name} on this computer is connected to ${c.elsewhere}. It works with one Lanka at a time: connecting here moves it back.` : c.what}
              </p>
            ) : (
              <p className="muted small">
                {INSTALL[c.id]}, then <button type="button" className="link" onClick={load}>check again</button>.
              </p>
            )}
            {c.id === 'codex' && c.found && (
              <p className="muted small">
                {c.connected && codex?.trouble ? TROUBLE[codex.trouble].fix
                  : c.connected && codex?.listening ? 'Your open Codex session answers messages here.'
                  : c.connected && codex && !codex.ready ? 'Check that Lanka’s request and reply tools are enabled in Codex.'
                  : 'Send a message to run Codex in the background using your Codex sign-in. No terminal needed.'}
              </p>
            )}
            {steps?.id === c.id && (
              <ul className="claude-local-steps">
                {steps.lines.map((s) => (
                  <li key={s}>
                    <Check size={13} aria-hidden /> {s}
                  </li>
                ))}
              </ul>
            )}
            {c.id === 'claude' && c.found && c.connected && !c.elsewhere && <p className="muted small">Lanka answers your chats with Claude Code in the background, one run per message. Nothing runs in between.</p>}
            {c.found && claude && (
              <RunControls cli={c.id} labelled up={c.id === 'codex'} clis={clis} thinking={claude.thinking} setThinking={(thinking) => setClaude({ ...claude, thinking })} />
            )}
          </li>
        ))}
      </ul>
      {connected.length > 0 && (
        <details className="claude-more">
          <summary>Watch it work in a session of your own</summary>
          <div className="claude-local">
            <StartSession connected={connected} pickModel={false} />
            <span className="muted small">The first time, say yes in that terminal when it asks whether you trust the folder.</span>
            {claude?.claudeDesktop && (
              <button type="button" className="btn" disabled={!clis.some((c) => c.id === 'claude' && c.connected)} onClick={() => void desktop()}>
                Open in Claude Desktop (requires first prompt)
              </button>
            )}
          </div>
        </details>
      )}
      {error && (
        <p className="form-error small" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
