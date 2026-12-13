import { useEffect, useState, type FormEvent } from 'react';
import { DEFAULT_TOKEN_DAYS, TOKEN_DAYS, type ApiToken } from '@lanka/core';
import { api } from '../api.ts';
import { CopyButton } from '../ui/CopyButton.tsx';
import { Modal } from '../ui/Modal.tsx';
import { askConfirm } from '../ui/confirm.tsx';
import { ClaudeSetup } from './ClaudeSetup.tsx';
import { isExpired, tokenFacts } from '../account/tokens.ts';

export const apiBase = (publicUrl?: string) => `${publicUrl || location.origin}/api/v1`;
export const mcpUrl = (publicUrl?: string) => `${publicUrl || location.origin}/mcp`;

const daysLabel = (d: number) => (d === 0 ? 'Never' : d === 365 ? '1 year' : `${d} days`);

/** Your API tokens: for AI agents and scripts using /api/v1. Settings → Advanced shows the panel; the Agents panel opens it as a dialog. */
export function TokensDialog({ onClose }: { onClose(): void }) {
  return (
    <Modal title="API tokens" onClose={onClose} width={600}>
      <TokensPanel />
    </Modal>
  );
}

export function TokensPanel() {
  const [tokens, setTokens] = useState<ApiToken[]>();
  const [name, setName] = useState('');
  const [days, setDays] = useState<number>(DEFAULT_TOKEN_DAYS);
  const [readOnly, setReadOnly] = useState(false);
  const [made, setMade] = useState<{ id: string; name: string; token: string }>();
  const [error, setError] = useState<string>();

  const load = () => api.tokens().then((r) => setTokens(r.tokens), (e: Error) => setError(e.message));
  useEffect(() => void load(), []);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setError(undefined);
    try {
      const { token, info } = await api.createToken(name.trim(), { days, readOnly });
      setMade({ id: info.id, name: info.name, token });
      setName('');
      void load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const revoke = async (t: ApiToken) => {
    if (!isExpired(t) && !(await askConfirm(`Revoke “${t.name}”? Anything using it stops working.`, { ok: 'Revoke', danger: true }))) return;
    await api.revokeToken(t.id).catch((e: Error) => setError(e.message));
    if (made?.id === t.id) setMade(undefined);
    void load();
  };

  const base = apiBase();
  const mcp = mcpUrl();
  return (
    <>
      <p className="muted small">An AI agent or script with a token reads and writes canvases as you. Its edits show under the token’s name.</p>
      {made && (
        <div className="token-new">
          <span className="small">
            <b>{made.name}</b>: copy it now. Lanka won’t show it again.
          </span>
          <div className="token-line">
            <code className="token-value">{made.token}</code>
            <CopyButton text={made.token} />
          </div>
        </div>
      )}
      {made && (
        <section className="token-claude" aria-labelledby="token-claude-title">
          <h3 id="token-claude-title">Connect Claude Code</h3>
          <ClaudeSetup token={made.token} />
        </section>
      )}
      <form className="token-form" onSubmit={create}>
        <div className="form-row">
          <input placeholder="Name, e.g. Claude" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required aria-label="Token name" />
          <button data-intent="create" className="btn primary" disabled={!name.trim()}>
            Create token
          </button>
        </div>
        <div className="token-options">
          <label>
            Can
            <select value={readOnly ? 'read' : 'write'} onChange={(e) => setReadOnly(e.target.value === 'read')}>
              <option value="write">Read and write</option>
              <option value="read">Read and comment</option>
            </select>
          </label>
          <label>
            Expires after
            <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {TOKEN_DAYS.map((d) => (
                <option key={d} value={d}>
                  {daysLabel(d)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="muted small">
          {readOnly
            ? 'Read and comment: reads canvases, comments, answers asks and marks your notifications read. It can’t change canvases.'
            : 'Read and write: everything you can do on canvases, as you.'}
        </p>
      </form>
      {error && <p className="form-error" role="alert">{error}</p>}
      {tokens && tokens.length > 0 && (
        <table className="users">
          <tbody>
            {tokens.map((t) => (
              <tr key={t.id} className={isExpired(t) ? 'is-expired' : undefined}>
                <td>
                  <div>{t.name}</div>
                  <div className="muted small">{tokenFacts(t)}</div>
                </td>
                <td className="row-buttons">
                  <button className={`btn small${isExpired(t) ? '' : ' danger'}`} onClick={() => void revoke(t)}>
                    {isExpired(t) ? 'Remove' : 'Revoke'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="token-addresses">
        <span className="muted small">API</span>
        <code className="token-value">{base}</code>
        <CopyButton text={base} />
        <span className="muted small">MCP</span>
        <code className="token-value">{mcp}</code>
        <CopyButton text={mcp} />
      </div>
      <p className="muted small">
        Agents start with <a href={`${base}/guide`} target="_blank" rel="noreferrer">GET /guide</a>, sending <code>Authorization: Bearer &lt;token&gt;</code>.
      </p>
    </>
  );
}
