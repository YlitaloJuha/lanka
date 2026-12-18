// The chat's agent and the other providers available in the model picker.

import type { AiCliId, ApiToken } from '@lanka/core';
import { api } from '../api.ts';
import { refreshAgents } from '../account/tokens.ts';
import { announce } from '../ui/announce.ts';
import { expectAgent } from './connecting.ts';
import { cliOf, RunPickers, type CanvasAccess } from './RunPickers.tsx';

export const CLI_ORDER: readonly AiCliId[] = ['claude', 'codex'];
export const CLI_NAMES: Record<AiCliId, string> = { claude: 'Claude Code', codex: 'Codex CLI' };

/** The CLI a token is for: Connect AI's own agents say so, any other token by its name. */
export const agentCli = (t: ApiToken | undefined): AiCliId => t?.cli ?? cliOf(t?.name);

export function agentOf(agents: readonly ApiToken[] | undefined, cli: AiCliId): ApiToken | undefined {
  return agents?.find((a) => a.connect && agentCli(a) === cli);
}

interface Props {
  cli: AiCliId;
  agents: readonly ApiToken[] | undefined;
  current?: ApiToken;
  stateText: string;
  warn?: boolean;
  onPick(tokenId: string): Promise<void>;
  onConnect(): void;
  onChanged(command: string | null): void;
  access: CanvasAccess;
  onAccess(value: CanvasAccess): void;
}

export function ProviderPicker({ cli, agents, current, stateText, warn, onPick, onConnect, onChanged, access, onAccess }: Props) {
  const providers = CLI_ORDER.toReversed().map((id) => {
    const agent = (id === cli && current) || agentOf(agents, id);
    const idle = !!agent && !agent.listening && !agent.ready && !agent.trouble;
    const state = !agent ? 'Not connected' : agent.trouble ? 'Needs attention' : idle ? 'Not running' : 'Ready';
    return {
      id, name: CLI_NAMES[id], state, connected: !!agent, idle,
      async select(startSession: boolean) {
        if (!agent) return onConnect();
        if (idle && startSession) {
          await api.aiSession(id);
          if (id === 'claude') expectAgent();
          refreshAgents();
          announce(`Starting ${CLI_NAMES[id]} in a terminal`);
        }
        if (cli !== id) await onPick(agent.id);
      },
    };
  });

  return (
    <RunPickers cli={cli} up onChanged={onChanged}
      chat={{ providers, stateText, warn, onConnect, access, onAccess }} />
  );
}
