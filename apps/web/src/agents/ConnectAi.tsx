// The same local providers on first start and in Settings.

import { useCallback, useEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { ArrowRight, Check, ChevronRight, ExternalLink, MessageSquare, Plug, RefreshCw, SquareTerminal, Unplug } from 'lucide-react';
import type { AiCli, AiCliId, AiSetup, ApiToken, ClaudeLocalInfo } from '@lanka/core';
import { api } from '../api.ts';
import { announce } from '../ui/announce.ts';
import { CopyButton } from '../ui/CopyButton.tsx';
import { askConfirm } from '../ui/confirm.tsx';
import { Loading, Throbber } from '../ui/Throbber.tsx';
import { refreshAgents, useAgents } from '../account/tokens.ts';
import { expectAgent, TROUBLE } from './connecting.ts';
import { ProviderLogo } from './ProviderLogo.tsx';
import { SetupSteps, setupStage } from './SetupSteps.tsx';
import { StartSession } from './StartSession.tsx';
import { RunControls } from './RunPickers.tsx';
import { openChat } from './useReports.ts';
import './providers.css';

const SETUP = {
  claude: { install: 'npm install -g @anthropic-ai/claude-code@latest', login: 'claude auth login', guide: 'https://code.claude.com/docs/en/setup#install-claude-code' },
  codex: { install: 'npm install -g @openai/codex', login: 'codex login', guide: 'https://github.com/openai/codex#installing-and-running-codex-cli' },
};

function Command({ cli, install = false }: { cli: AiCli; install?: boolean }) {
  const cmd = install ? cli.installCommand ?? SETUP[cli.id].install : SETUP[cli.id].login;
  return (
    <div className="ai-command">
      <code>{cmd}</code>
      <CopyButton text={cmd} name={`Copy ${install ? 'install' : 'sign-in'} command for ${cli.name}`} />
    </div>
  );
}

function connection(cli: AiCli, agent: ApiToken | undefined, auth: keyof typeof AUTH | undefined) {
  if (!cli.found) return { state: cli.canSetup ? 'Not installed' : 'Not found', tone: 'missing', hint: cli.canSetup ? '' : 'Install the CLI, then refresh to connect it.' };
  if (cli.elsewhere) return { state: 'Connected elsewhere', tone: 'warning', hint: `Connecting here moves ${cli.name} from ${cli.elsewhere} to this Lanka.` };
  if (!cli.connected) return { state: 'Detected', tone: 'found', hint: cli.what };
  if (agent?.trouble === 'codex-login') {
    if (auth === 'signed-in') return { state: 'Ready to retry', tone: 'on', hint: 'Retry the saved message in your chat.' };
    if (cli.canSetup) return { state: TROUBLE[agent.trouble].short, tone: 'warning', hint: 'Sign in here, then retry the saved message in your chat.' };
  }
  if (agent?.trouble) return { state: TROUBLE[agent.trouble].short, tone: 'warning', hint: TROUBLE[agent.trouble].fix };
  if (agent?.attention) return { state: 'Needs attention', tone: 'warning', hint: agent.attention.message };
  if (agent?.listening) return { state: 'Listening', tone: 'on', hint: `Your open ${cli.name} session answers messages here.` };
  if (agent?.running) return { state: 'Answering', tone: 'on', hint: 'Your message is in progress.' };
  if (cli.id === 'codex' && agent && !agent.ready) return { state: 'Needs attention', tone: 'warning', hint: 'Check that Lanka’s request and reply tools are enabled in Codex.' };
  return { state: cli.id === 'codex' ? 'Configured' : 'Connected', tone: 'on', hint: `Lanka runs ${cli.name} in the background when you send a message. No terminal needed.` };
}

const AUTH = { 'signed-in': 'Signed in', 'signed-out': 'Signed out', unknown: 'Couldn’t verify sign-in', waiting: 'Finish signing in through your terminal, then check again.' };
type Action = 'install' | 'login' | 'check' | 'connect' | 'chat';

/** Authentication belongs to the provider. Checking it and adding Lanka's tools are separate actions. */
function ProviderCard({ cli, agent, loading, refresh, onChat, defaults, setup, welcome, highlight }: {
  welcome: boolean;
  highlight: boolean;
  cli: AiCli;
  agent?: ApiToken;
  loading: boolean;
  refresh(): void;
  onChat?(): void;
  defaults?: ReactNode;
  setup: ReturnType<typeof useProviderSetup>;
}) {
  const [checked, setAuth] = useState<keyof typeof AUTH>();
  const auth = checked ?? (cli.connected && cli.setup?.phase === 'ready' ? 'signed-in' : undefined);
  const [busy, setBusy] = useState<Action>();
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string>();
  const [details, setDetails] = useState(false);
  const [steps, setSteps] = useState<{ connected: boolean; lines: string[] }>();

  const run = useCallback(async (action: Action) => {
    setBusy(action);
    setError(undefined);
    try {
      if (action === 'install') {
        const prompt = `Install ${cli.name} globally with npm? Lanka will run this command in a terminal.\n\n${SETUP[cli.id].install}`;
        if (!await askConfirm(prompt, { ok: 'Install' })) return;
        await api.aiInstall(cli.id);
        setInstalling(true);
      } else if (action === 'chat' && agent) {
        const { id } = await api.openAgentChat(agent.id);
        openChat(id);
        onChat?.();
      } else if (action === 'connect') {
        setSteps(undefined);
        const r = await (cli.connected ? api.aiDisconnect(cli.id) : api.aiConnect(cli.id));
        setSteps({ connected: !cli.connected, lines: r.steps });
        if (!cli.connected && cli.id === 'claude') expectAgent();
        announce(`${cli.name} is ${cli.connected ? 'disconnected' : cli.id === 'codex' ? 'configured' : 'connected'}`);
        refresh();
        if (!cli.connected && (!auth || auth === 'unknown')) {
          setBusy('check');
          setAuth((await api.aiCheck(cli.id)).auth);
        }
      } else if (action === 'login') {
        await api.aiLogin(cli.id);
        setAuth('waiting');
      } else if (action === 'check') {
        setAuth(undefined);
        setAuth((await api.aiCheck(cli.id)).auth);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  }, [cli, agent, refresh, onChat, auth]);

  useEffect(() => {
    if ((!installing && auth !== 'waiting') || busy) return;
    const check = () => {
      if (installing) {
        setInstalling(false);
        refresh();
      } else void run('check');
    };
    window.addEventListener('focus', check, { once: true });
    return () => window.removeEventListener('focus', check);
  }, [installing, auth, busy, refresh, run]);

  const { state, tone, hint } = connection(cli, agent, auth);
  const signedOut = auth === 'signed-out';
  const stage = setupStage(cli.setup);
  const pending = setup.pending[cli.id];
  const retry = cli.setup?.phase === 'failed' || cli.setup?.phase === 'cancelled';
  const auto = cli.canSetup && !cli.elsewhere;
  const disabled = !!busy || !!pending || loading;
  const label = retry ? 'Retry setup' : cli.connected ? 'Sign in' : 'Set up';
  const status = stage?.[1] ?? (cli.setup?.phase === 'failed' ? 'Setup failed' : cli.setup?.phase === 'cancelled' ? 'Setup cancelled' : state);
  const issue = setup.errors[cli.id] ?? cli.setup?.error ?? error;
  const actionClass = welcome ? 'btn small' : 'btn';
  const automatic = (
    <button type="button" className={highlight ? actionClass + ' primary' : actionClass}
      disabled={disabled} data-intent="join" aria-label={`${label}${retry || cli.connected ? ' for' : ''} ${cli.name}`} onClick={() => setup.start(cli.id)}>
      {pending === 'start' ? <Loading label="Starting…" /> : label}
    </button>
  );
  return (
    <li className="ai-cli" aria-label={cli.name}>
      <div className="ai-cli-main">
        <div className="ai-row ai-cli-head">
          <ProviderLogo cli={cli.id} size={26} />
          <div className="ai-grow">
            <b>{cli.name}</b>
            <span className={`ai-cli-state is-${stage ? 'found' : retry ? 'warning' : tone}`} aria-live="polite">
              {stage && cli.setup?.phase !== 'queued' ? <Loading label={status} /> : status}
            </span>
          </div>
          {stage ? cli.setup?.phase !== 'connecting' && (
            <button type="button" className={actionClass} disabled={!!pending} aria-label={`Cancel setup for ${cli.name}`} onClick={() => setup.cancel(cli.id)}>
              {pending === 'cancel' ? 'Cancelling…' : 'Cancel'}
            </button>
          ) : (
            <div className="ai-row">
              {cli.found && (
                <button type="button" className={cli.connected || auto ? actionClass + ' ghost' : actionClass} data-intent={cli.connected ? undefined : 'join'}
                  disabled={disabled} aria-label={`${cli.connected ? 'Disconnect' : 'Connect'} ${cli.name}`} onClick={() => void run('connect')}
                  title={auto && !cli.connected ? 'Connect Lanka’s tools using an existing sign-in' : undefined}>
                  {busy === 'connect' ? <Loading label="Working…" /> : cli.connected ? <><Unplug size={13} aria-hidden /> Disconnect</> : <><Plug size={13} aria-hidden /> {auto ? 'Connect only' : 'Connect'}</>}
                </button>
              )}
              {auto && (!cli.connected || retry) && automatic}
              {cli.connected && agent && onChat && (
                <button type="button" className={actionClass} disabled={disabled} aria-label={`Open chat with ${cli.name}`} onClick={() => void run('chat')}>
                  {busy === 'chat' ? <Loading label="Opening…" /> : <><MessageSquare size={13} aria-hidden /> Open chat</>}
                </button>
              )}
              {!auto && !cli.found && cli.canInstall && (
                <button type="button" className="btn small" disabled={disabled} onClick={() => void run('install')}>
                  <SquareTerminal size={14} aria-hidden /> Install in terminal…
                </button>
              )}
              {!auto && !cli.found && !cli.canInstall && (
                <a className="btn small" href={SETUP[cli.id].guide} target="_blank" rel="noreferrer" aria-label={`Installation guide for ${cli.name}`}>
                  Installation guide <ExternalLink size={13} aria-hidden />
                </a>
              )}
            </div>
          )}
        </div>
        {stage ? <SetupSteps cli={cli} /> : hint && (
          <p className={tone === 'warning' ? 'ai-warning' : 'muted'}>
            {installing ? 'Finish the installation in your terminal, then return to Lanka.' : signedOut && cli.connected ? `Sign in to ${cli.name} to answer messages in Lanka.` : hint}
          </p>
        )}
        {!stage && steps && steps.connected === cli.connected && steps.lines.length > 0 && (
          <ul className="ai-steps">{steps.lines.map((s) => <li key={s}><Check size={13} aria-hidden /> {s}</li>)}</ul>
        )}
        {issue && <span className="form-error" role="alert">{issue}</span>}
      </div>
      <div className="ai-account">
        <div className="ai-row">
          <button type="button" className="ai-expand" aria-expanded={details} onClick={() => setDetails(!details)}>
            <ChevronRight size={13} aria-hidden /> Setup details
          </button>
          {cli.found && !stage && <>
            <span className={`ai-auth${signedOut || auth === 'unknown' ? ' ai-warning' : ''}`} role="status">{auth && AUTH[auth]}</span>
            <button type="button" className={actionClass} disabled={disabled} onClick={() => void run('check')}>
              {busy === 'check' ? <Loading label="Checking…" /> : 'Check sign-in'}
            </button>
            {auto ? cli.connected && !retry && auth !== 'signed-in' && automatic : (
              <button type="button" className={`${actionClass}${signedOut ? ' primary' : ''}`} disabled={disabled} onClick={() => void run('login')}>
                {busy === 'login' ? <Loading label="Opening…" /> : <><SquareTerminal size={14} aria-hidden /> {auth === 'signed-in' ? 'Change account' : 'Open sign-in'}</>}
              </button>
            )}
          </>}
        </div>
        {details && (
          <div className="ai-detail-body">
            {cli.path && <div>Detected program <code>{cli.path}</code></div>}
            {!cli.found && <>
              <span>Install manually in a terminal, then refresh.</span>
              <Command cli={cli} install />
              {auto && <a href={SETUP[cli.id].guide} target="_blank" rel="noreferrer" aria-label={`Installation guide for ${cli.name}`}>Installation guide <ExternalLink size={12} aria-hidden /></a>}
            </>}
            <span>Sign in manually in a terminal.</span>
            <Command cli={cli} />
            {cli.found && auto && !stage && (
              <button type="button" className="btn small" disabled={disabled} onClick={() => void run('login')}>
                <SquareTerminal size={14} aria-hidden /> Sign in through Terminal
              </button>
            )}
          </div>
        )}
      </div>
      {cli.found && !stage && defaults && <div className="ai-defaults">{defaults}</div>}
    </li>
  );
}

function useProviderSetup(clis: AiCli[] | undefined, setClis: Dispatch<SetStateAction<AiCli[] | undefined>>, loading: boolean, refresh: () => void) {
  const [pending, setPending] = useState<Partial<Record<AiCliId, 'start' | 'cancel'>>>({});
  const [errors, setErrors] = useState<Partial<Record<AiCliId, string>>>({});
  const [offline, setOffline] = useState(false);
  const sending = Object.values(pending).some(Boolean);
  const running = clis?.some((c) => setupStage(c.setup));

  // Poll the small status endpoint. Detect programs and reload agents only when a job finishes.
  useEffect(() => {
    if (!clis || !running || loading || sending) return;
    let stale = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const { setups } = await api.aiSetups();
        if (stale) return;
        setOffline(false);
        let changed = false;
        let finished = false;
        const next = clis.map((c) => {
          const s = setups[c.id];
          if (!setupStage(c.setup) || (s?.phase === c.setup?.phase && s?.url === c.setup?.url)) return c;
          changed = true;
          if (!setupStage(s)) {
            finished = true;
            if (s?.phase === 'ready' && c.id === 'claude') expectAgent();
          }
          return { ...c, setup: s };
        });
        if (changed) {
          setClis(next);
          if (finished) refresh();
          return;
        }
      } catch {
        if (stale) return;
        setOffline(true);
      }
      timer = setTimeout(poll, 800);
    };
    timer = setTimeout(poll, 500);
    return () => { stale = true; clearTimeout(timer); };
  }, [clis, setClis, running, loading, sending, refresh]);

  const run = async (id: AiCliId, action: 'start' | 'cancel') => {
    setPending((jobs) => ({ ...jobs, [id]: action }));
    setErrors((e) => ({ ...e, [id]: undefined }));
    try {
      let setup: AiSetup;
      if (action === 'cancel') {
        await api.aiCancelSetup(id);
        setup = { phase: 'cancelled' };
      } else setup = await api.aiSetup(id);
      setClis((list) => list?.map((c) => c.id === id ? { ...c, setup } : c));
      if (!setupStage(setup)) refresh();
    } catch (e) {
      setErrors((previous) => ({ ...previous, [id]: (e as Error).message }));
    } finally {
      setPending((jobs) => ({ ...jobs, [id]: undefined }));
    }
  };
  return { pending, errors, offline: running && offline, busy: running || sending, start: (id: AiCliId) => void run(id, 'start'), cancel: (id: AiCliId) => void run(id, 'cancel') };
}

export function ConnectAi({ onChat, initial, onStart }: { onChat?(): void; initial?: AiCli[]; onStart?(): void }) {
  const { agents } = useAgents(!onStart);
  const [clis, setClis] = useState<AiCli[] | undefined>(initial);
  const [claude, setClaude] = useState<ClaudeLocalInfo>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(!initial);
  const request = useRef(0);

  const load = useCallback(async () => {
    const n = ++request.current;
    setLoading(true);
    setError(undefined);
    const [list, local] = await Promise.allSettled([api.aiClis(), onStart ? undefined : api.claudeLocal()]);
    if (n !== request.current) return;
    if (list.status === 'fulfilled') setClis(list.value.clis);
    if (local.status === 'fulfilled') setClaude(local.value);
    const failure = list.status === 'rejected' ? list : local.status === 'rejected' ? local : undefined;
    if (failure) setError(failure.reason.message);
    setLoading(false);
  }, [onStart]);

  useEffect(() => {
    if (!initial) void load();
  }, [load, initial]);

  const refresh = useCallback(() => {
    refreshAgents();
    void load();
  }, [load]);

  const setup = useProviderSetup(clis, setClis, loading, refresh);
  const available = clis?.filter((c) => c.canSetup && !c.connected && !c.elsewhere) ?? [];
  const connected = clis?.filter((c) => c.found && c.connected) ?? [];
  return (
    <section className="ai-setup" aria-label="Local providers">
      <div className="ai-row ai-overview">
        <div className="ai-grow muted">
          {available.length ? 'Setup installs missing CLIs, checks your sign-in and connects each provider to Lanka.' : 'Use your existing CLI sign-in.'}
          {!onStart && <> Keep Lanka open while you use its tools.</>}
        </div>
        {available.length > 1 && (
          <button type="button" className="btn" data-intent="join" disabled={loading || setup.busy} onClick={() => available.forEach((c) => setup.start(c.id))}>
            Set up all
          </button>
        )}
        <button type="button" className="icon large" title="Refresh providers" aria-label="Refresh providers" disabled={loading || !!setup.pending.claude || !!setup.pending.codex} onClick={refresh}>
          {loading ? <Throbber /> : <RefreshCw size={14} aria-hidden />}
        </button>
      </div>
      {setup.offline && <p className="ai-warning" role="status">Couldn’t check setup progress. Retrying…</p>}
      {error && <p className="form-error small" role="alert">{error}</p>}
      <ul className="ai-clis">
        {clis?.map((c) => (
          <ProviderCard
            key={`${c.id}:${setupStage(c.setup) ? 'active' : c.path ?? c.found}`}
            setup={setup}
            welcome={!!onStart}
            highlight={!!onStart && !setup.busy && !connected.length && available[0]?.id === c.id}
            cli={c}
            agent={agents?.find((a) => a.cli === c.id)}
            refresh={refresh}
            onChat={onChat}
            loading={loading}
            defaults={claude && (
              <RunControls cli={c.id} labelled up={c.id === 'codex'} clis={clis} thinking={claude.thinking} setThinking={(thinking) => setClaude({ ...claude, thinking })} />
            )}
          />
        ))}
      </ul>
      {onStart && (
        <footer className="ai-start">
          {setup.busy && <p className="muted">Setup continues in the background. Return to Settings → Providers to finish.</p>}
          <button type="button" className={connected.length ? 'btn large primary' : 'btn inline'} onClick={onStart}>
            {connected.length ? <>Start using Lanka <ArrowRight size={16} aria-hidden /></> : setup.busy ? 'Continue setup later' : 'Start without an agent'}
          </button>
        </footer>
      )}
      {!onStart && connected.length > 0 && (
        <details className="ai-details ai-session">
          <summary><ChevronRight size={14} aria-hidden /> Watch it work in a session of your own</summary>
          <div className="ai-detail-body">
            <div className="ai-row">
              <StartSession connected={connected} pickModel={false} />
            </div>
            <span className="muted small">Only trust the folder in the terminal if you recognise it.</span>
            {claude?.claudeDesktop && (
              <button type="button" className="btn" disabled={!connected.some((c) => c.id === 'claude')} onClick={() => void api.claudeLocalDesktop().catch((e: Error) => setError(e.message))}>
                Open in Claude Desktop (requires first prompt)
              </button>
            )}
          </div>
        </details>
      )}
    </section>
  );
}
