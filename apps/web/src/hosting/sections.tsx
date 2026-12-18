// Settings, one card per area.

import { useState, type FormEvent, type ReactNode } from 'react';
import type { EngineSettings, SettingKey, SettingsPatch } from '@lanka/core';
import { apiBase, mcpUrl, TokensPanel } from '../agents/TokensDialog.tsx';
import { navigate } from '../router.ts';
import { CopyButton } from '../ui/CopyButton.tsx';

const ENV: Record<SettingKey, string> = {
  maxUploadMb: 'LANKA_MAX_UPLOAD_MB',
  watchPoll: 'LANKA_WATCH_POLL',
  backupHour: 'LANKA_BACKUP_HOUR',
  backupKeep: 'LANKA_BACKUP_KEEP',
  snapshotHours: 'LANKA_SNAPSHOT_HOURS',
};

export interface SectionProps {
  settings: EngineSettings;
  save(patch: SettingsPatch): Promise<void>;
  submitLabel?: string;
  onSaved?(): void;
}

export function Locked({ k, settings }: { k: SettingKey; settings: EngineSettings }) {
  return settings.locked.includes(k) ? <span className="h-locked">Set by {ENV[k]}</span> : null;
}

/** A settings card: the form's submit saves `patch()`. */
export function Card(props: SectionProps & { title: string; intro: ReactNode; patch(): SettingsPatch; disabled?: boolean; children: ReactNode }) {
  const [state, setState] = useState<{ busy?: boolean; error?: string; saved?: boolean }>({});
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setState({ busy: true });
    try {
      const patch = props.patch();
      if (Object.keys(patch).length) await props.save(patch);
      setState({ saved: true });
      props.onSaved?.();
    } catch (err) {
      setState({ error: (err as Error).message });
    }
  };
  return (
    <form className="h-card" onSubmit={submit} onChange={() => state.saved && setState({})}>
      <header>
        <h2>{props.title}</h2>
        <p className="muted">{props.intro}</p>
      </header>
      <div className="h-body">{props.children}</div>
      <footer>
        {state.error && <span className="form-error" role="alert">{state.error}</span>}
        {state.saved && !props.submitLabel && <span className="h-saved">Saved</span>}
        <button className="btn primary" disabled={state.busy || props.disabled}>
          {props.submitLabel ?? 'Save'}
        </button>
      </footer>
    </form>
  );
}

export function StorageSection(props: SectionProps) {
  const { settings } = props;
  const [mb, setMb] = useState(String(settings.maxUploadMb));
  const [poll, setPoll] = useState(settings.watchPoll);
  const mbLocked = settings.locked.includes('maxUploadMb');
  const pollLocked = settings.locked.includes('watchPoll');
  return (
    <Card
      {...props}
      title="Storage"
      intro="Canvases are plain folders of JSON and Markdown. People, editors and AI agents can work on them directly."
      patch={() => ({ ...(mbLocked ? {} : { maxUploadMb: Math.max(1, Math.round(Number(mb) || 1)) }), ...(pollLocked ? {} : { watchPoll: poll }) })}
    >
      <label className="hp-setting">
        <span>Largest upload (MB) <Locked k="maxUploadMb" settings={settings} /></span>
        <input type="number" min={1} max={10000} value={mb} onChange={(e) => setMb(e.target.value)} disabled={mbLocked} className="h-narrow" />
      </label>
      <label className="hp-setting">
        <span>
          Check the folder for outside edits by polling <Locked k="watchPoll" settings={settings} />
          <span className="h-hint">Useful on network shares that miss file events. Uses a little more CPU.</span>
        </span>
        <input type="checkbox" className="switch" checked={poll} onChange={(e) => setPoll(e.target.checked)} disabled={pollLocked} />
      </label>
    </Card>
  );
}

export function AiAccessSection() {
  const base = apiBase();
  const mcp = mcpUrl();
  const curl = `curl -H "Authorization: Bearer $LANKA_TOKEN" ${base}/guide`;
  return (
    <section className="h-card">
      <header>
        <h2>Other clients</h2>
        <p className="muted">Create a token in <button className="link" type="button" onClick={() => navigate('/settings/advanced')}>Advanced</button> to connect an MCP client or a script.</p>
      </header>
      <div className="h-body">
        <div className="h-field">
          MCP server (Streamable HTTP)
          <div className="h-row">
            <code className="h-path">{mcp}</code>
            <CopyButton text={mcp} name="Copy MCP server address" />
          </div>
        </div>
        <div className="h-field">
          HTTP API
          <div className="h-row">
            <code className="h-path">{base}</code>
            <CopyButton text={base} name="Copy HTTP API address" />
          </div>
        </div>
        <details className="h-steps">
          <summary>Connection instructions</summary>
          <p>For MCP, send the token as <code>Authorization: Bearer $LANKA_TOKEN</code>. The client acts as you.</p>
          <p>For HTTP, set <code>LANKA_TOKEN</code> and fetch the API guide.</p>
          <div className="h-row">
            <code className="h-path" title={curl}>{curl}</code>
            <CopyButton text={curl} name="Copy API guide command" />
          </div>
          <p>Agents editing files should read <code>AGENTS.md</code> and <code>README.md</code> in the project folder. Check <code>.lanka/locks.json</code> for notes being edited.</p>
        </details>
      </div>
    </section>
  );
}

export function AdvancedSection() {
  return (
    <section className="h-card">
      <header>
        <h2>API tokens</h2>
        <p className="muted">Create tokens here for scripts and other clients. For Claude Code or Codex CLI, choose Connect AI in the sidebar.</p>
      </header>
      <div className="h-body">
        <TokensPanel />
      </div>
    </section>
  );
}
