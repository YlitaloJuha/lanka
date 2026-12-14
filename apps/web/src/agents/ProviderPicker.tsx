// Choose a connected provider, start its session or open Connect AI.

import { useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { AiCliId, ApiToken } from '@lanka/core';
import { api } from '../api.ts';
import { refreshAgents } from '../account/tokens.ts';
import { announce } from '../ui/announce.ts';
import { useMenuKeys, usePopover } from '../ui/usePopover.ts';
import { expectAgent } from './connecting.ts';
import { ProviderLogo } from './ProviderLogo.tsx';
import { cliOf } from './RunPickers.tsx';

export const CLI_ORDER: readonly AiCliId[] = ['claude', 'codex'];
export const CLI_NAMES: Record<AiCliId, string> = { claude: 'Claude Code', codex: 'Codex CLI' };

/** The CLI a token is for: Connect AI's own agents say so, any other token by its name. */
export const agentCli = (t: ApiToken | undefined): AiCliId => t?.cli ?? cliOf(t?.name);

type State = 'ready' | 'idle' | 'none' | 'trouble';
const WORDS: Record<State, string> = { ready: 'Ready', idle: 'Not running', none: 'Not connected', trouble: 'Needs attention' };
const ACTIONS: Record<State, string> = { ready: '', idle: 'Start session', none: 'Connect AI…', trouble: '' };

/** A CLI's agent: the newest Connect AI token for it; Claude Code's falls back to any other token of that name. */
export function agentOf(agents: readonly ApiToken[] | undefined, cli: AiCliId): ApiToken | undefined {
  return agents?.find((a) => a.connect && agentCli(a) === cli);
}

const stateOf = (a: ApiToken | undefined): State => (!a ? 'none' : a.trouble ? 'trouble' : a.listening || a.ready ? 'ready' : 'idle');

interface Props {
  /** The CLI the chat's agent runs on. */
  cli: AiCliId;
  agents: readonly ApiToken[] | undefined;
  /** The chat's own agent: its row, even when it is an API token made by hand. */
  current?: ApiToken | undefined;
  /** The agent's own words for its state (listening, warnings): the button's tooltip and its screen-reader line. */
  stateText: string;
  /** Show the name in the warning colour. */
  warn?: boolean;
  /** Chat with this agent: a new chat when this one has words in it. */
  onPick(tokenId: string): void;
  onConnect(): void;
}

export function ProviderPicker({ cli, agents, current, stateText, warn, onPick, onConnect }: Props) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const box = usePopover(open, (o) => {
    setOpen(o);
    if (!o) setError(undefined);
  });
  useMenuKeys(box, open, setOpen);
  const rowAgent = (c: AiCliId) => (c === cli && current) || agentOf(agents, c);
  const choose = async (c: AiCliId) => {
    const agent = rowAgent(c);
    const state = stateOf(agent);
    if (!agent) {
      setOpen(false);
      onConnect();
      return;
    }
    if (state === 'idle') {
      setBusy(true);
      setError(undefined);
      try {
        await api.aiSession(c);
        if (c === 'claude') expectAgent();
        refreshAgents();
        announce(`Starting ${CLI_NAMES[c]} in a terminal`);
      } catch (e) {
        setError((e as Error).message);
        return;
      } finally {
        setBusy(false);
      }
    }
    setOpen(false);
    if (c !== cli || state === 'idle') onPick(agent.id);
  };
  return (
    <div className="chat-pick chat-state" ref={box}>
      <button
        type="button"
        className={`chat-provider ${warn ? 'is-warn' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`${CLI_NAMES[cli]}: ${stateText}`}
        onClick={() => setOpen((o) => !o)}
      >
        <ProviderLogo cli={cli} size={16} />
        <span>{CLI_NAMES[cli]}</span>
        <ChevronDown size={12} aria-hidden />
        <span className="sr-only">: {stateText}</span>
      </button>
      {open && (
        <div className="menu chat-pick-menu chat-provider-menu is-up" role="menu" aria-label="Chat with">
          <div className="menu-group">Chat with</div>
          {CLI_ORDER.map((c) => {
            const state = stateOf(rowAgent(c));
            return (
              <button key={c} type="button" role="menuitemradio" aria-checked={c === cli} className="menu-item chat-provider-row" disabled={busy} data-cli={c} onClick={() => void choose(c)}>
                <ProviderLogo cli={c} size={16} />
                <span className="chat-pick-words">
                  <span>{CLI_NAMES[c]}</span>
                  <small className={`chat-provider-state is-${state}`}>
                    {WORDS[state]}
                    {ACTIONS[state] && <> · {ACTIONS[state]}</>}
                  </small>
                </span>
                {c === cli && <Check size={14} className="menu-check" aria-hidden />}
              </button>
            );
          })}
          {error && (
            <p className="form-error small chat-provider-error" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
