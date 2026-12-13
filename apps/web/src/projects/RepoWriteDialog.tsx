// The linked repo's write token (Git write-back, G6): owners and admins paste a token that may open issues and make
// branches, apart from the read token. The host's token page opens pre-filled; the token goes to the server once and
// never comes back.

import { useState, type FormEvent, type ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { GITHUB_WEB, wordsOf, type GitHostKind, type RepoBoard, type RepoLinkInfo } from '@lanka/core';
import { api } from '../api.ts';
import { announce } from '../ui/announce.ts';
import { askConfirm } from '../ui/confirm.tsx';
import { formatDate } from '../ui/dates.ts';
import { Field } from '../ui/Field.tsx';
import { Modal } from '../ui/Modal.tsx';

type Scope = 'both' | 'issues';

/** GitHub's new fine-grained token page for writing: Issues, and Contents unless only issues; one owner, 90 days. */
export function writeTokenUrl(repo: string, scope: Scope): string {
  const [owner, name] = repo.split('/');
  const q = new URLSearchParams({
    name: `Lanka write${name ? ` ${name}` : ''}`.slice(0, 40),
    description: 'Issues and branches from Lanka items',
    ...(owner && name ? { target_name: owner } : {}),
    expires_in: '90',
    issues: 'write',
    ...(scope === 'both' ? { contents: 'write' } : {}),
  });
  return `https://github.com/settings/personal-access-tokens/new?${q.toString()}`;
}

/** Hosts Lanka writes to, with how to make the token and what it needs, in the host's names. */
export const WRITE_HELP: Partial<Record<GitHostKind, { make(repo: string, scope: Scope, webBase: string): ReactNode; placeholder: string; issues: string; branches: string }>> = {
  github: {
    make: (repo, scope) => (
      <>
        <a className="btn small" href={writeTokenUrl(repo, scope)} target="_blank" rel="noreferrer">
          Make a token on GitHub <ExternalLink size={13} />
        </a>
        <span className="muted small"> Pre-filled. Under Repository access, pick only this repository.</span>
      </>
    ),
    placeholder: 'github_pat_…',
    issues: 'Issues: write',
    branches: 'Contents: write',
  },
  gitlab: {
    make: (_repo, _scope, webBase) => (
      <>
        <a className="btn small" href={`${webBase}/-/user_settings/personal_access_tokens?${new URLSearchParams({ name: 'Lanka write', scopes: 'api' }).toString()}`} target="_blank" rel="noreferrer">
          Make a token on GitLab <ExternalLink size={13} />
        </a>
        <span className="muted small"> Pre-filled with the api scope, the one GitLab needs to open issues and branches. A project access token with the Developer role works too.</span>
      </>
    ),
    placeholder: 'glpat-…',
    issues: 'The api scope',
    branches: 'the api scope',
  },
  gitea: { make: (_repo, _scope, webBase) => giteaWrite('Gitea', webBase), placeholder: '', issues: 'write:issue', branches: 'write:repository' },
  forgejo: { make: (_repo, _scope, webBase) => giteaWrite('Forgejo', webBase), placeholder: '', issues: 'write:issue', branches: 'write:repository' },
};

function giteaWrite(name: string, webBase: string) {
  return (
    <>
      <a className="btn small" href={`${webBase}/user/settings/applications`} target="_blank" rel="noreferrer">
        Make a token on {name} <ExternalLink size={13} />
      </a>
      <span className="muted small"> Give it write:issue, and write:repository for branches.</span>
    </>
  );
}

export function RepoWriteDialog({ projectId, link, onClose, onSaved }: { projectId: string; link: RepoLinkInfo; onClose(): void; onSaved(board?: RepoBoard): void }) {
  const w = wordsOf(link);
  const help = WRITE_HELP[link.host?.kind ?? 'github'];
  const [scope, setScope] = useState<Scope>('both');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const write = link.write;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const board = await api.setRepoWrite(projectId, token.trim());
      announce('Write token saved');
      onSaved(board);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!(await askConfirm(`Remove the write token? Lanka then opens no issues and makes no branches on ${link.repo}. The token itself stays on ${w.host} until you delete it there.`, { ok: 'Remove', danger: true }))) return;
    try {
      await api.clearRepoWrite(projectId);
      announce('Write token removed');
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Modal title={`Write access to ${link.repo}`} onClose={onClose} width={520}>
      <form className="stack git-link" onSubmit={save}>
        <p className="small">
          With a write token, people who edit this project's canvases can open an issue or start a branch from an item, and their agents can too. It is a token of its own: the board keeps reading with the read token.
        </p>
        {write && (
          <p className="git-notice small">
            A write token from {write.by.name} is set since {formatDate(write.at)}
            {write.expiresAt ? `, until ${formatDate(write.expiresAt)}` : ''}.{write.missing.length ? ` ${w.host} refused it for lack of ${write.missing.join(', ')}.` : ''} A new one replaces it.
          </p>
        )}
        {help && (
          <fieldset className="git-presets">
            <legend>What it may do</legend>
            <label>
              <input type="radio" name="scope" checked={scope === 'both'} onChange={() => setScope('both')} />
              <span>
                <b>Issues and branches</b>
                <span className="muted small">
                  {help.issues} and {help.branches}. {help.branches} could also push code; Lanka only makes branches with it.
                </span>
              </span>
            </label>
            <label>
              <input type="radio" name="scope" checked={scope === 'issues'} onChange={() => setScope('issues')} />
              <span>
                <b>Issues only</b>
                <span className="muted small">{help.issues}. Branches stay a git line to copy.</span>
              </span>
            </label>
          </fieldset>
        )}
        <ol className="git-steps">
          {help && <li>{help.make(link.repo, scope, link.host?.webBase ?? GITHUB_WEB)}</li>}
          <li>
            <Field label="Paste it" hint="Lanka seals it on the server. It never goes to a browser, an agent or the audit log.">
              <input data-autofocus type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={help?.placeholder ?? ''} maxLength={300} autoComplete="off" spellCheck={false} required />
            </Field>
          </li>
        </ol>
        <p className="git-notice small">Each issue and branch Lanka makes is in the audit log, with who asked for it.</p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-foot">
          {write && (
            <span className="foot-start">
              <button type="button" className="btn danger" onClick={() => void remove()}>
                Remove
              </button>
            </span>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !token.trim()}>
            {busy ? 'Testing…' : 'Test and save'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
