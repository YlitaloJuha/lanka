// Settings, one card per area.

import { useState, type FormEvent, type ReactNode } from 'react';
import type { EngineSettings, SettingKey, SettingsPatch } from '@lanka/core';
import { apiBase, mcpUrl, TokensPanel } from '../agents/TokensDialog.tsx';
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
      <label>
        Largest upload (MB)
        <input type="number" min={1} max={10000} value={mb} onChange={(e) => setMb(e.target.value)} disabled={mbLocked} className="h-narrow" />
        <Locked k="maxUploadMb" settings={settings} />
      </label>
      <label className="check">
        <input type="checkbox" checked={poll} onChange={(e) => setPoll(e.target.checked)} disabled={pollLocked} />
        Check the folder for outside edits by polling
        <Locked k="watchPoll" settings={settings} />
      </label>
      <span className="h-hint">For a folder on a network share, where file events don't arrive. Uses a little more CPU.</span>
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
        <h2>AI</h2>
        <p className="muted">Connect Claude Code or Codex CLI from the Lanka menu → Connect AI…. Agents work on canvases live through the API, or on the files in the project folder.</p>
      </header>
      <div className="h-body">
        <div className="h-field">
          MCP server (Streamable HTTP)
          <div className="h-row">
            <code className="h-path">{mcp}</code>
            <CopyButton text={mcp} />
          </div>
        </div>
        <div className="h-field">
          HTTP API
          <div className="h-row">
            <code className="h-path">{base}</code>
            <CopyButton text={base} />
          </div>
        </div>
        <ol className="h-steps">
          <li>Make a token: Settings → Advanced. The agent acts as you.</li>
          <li>Claude Code and Codex CLI: Lanka menu → Connect AI…. Other MCP clients: the address above, with a token in the same header.</li>
          <li>
            Scripts and other agents use the HTTP API. It starts with the guide: <code>{curl}</code>
          </li>
          <li>
            Agents editing files read <code>AGENTS.md</code> and <code>README.md</code> in the project folder. Notes being edited are listed in <code>.lanka/locks.json</code>.
          </li>
        </ol>
      </div>
    </section>
  );
}

export function AdvancedSection() {
  return (
    <section className="h-card">
      <header>
        <h2>API tokens</h2>
        <p className="muted">For scripts and other AI clients. Connect AI in the Lanka menu sets up both AI CLIs without one.</p>
      </header>
      <div className="h-body">
        <TokensPanel />
      </div>
    </section>
  );
}
