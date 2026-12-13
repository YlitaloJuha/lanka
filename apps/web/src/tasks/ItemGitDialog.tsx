// An item's issue and branch (Git write-back, G6): the title, body and branch name Lanka offers, and either the write
// (the project's write token, for members who edit the canvas) or the text to copy instead. One dialog for the app
// (`ItemGitHost` in App.tsx), opened by `openItemGit` from the note header, the state menu, the shape popover and the
// Tasks rows.

import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { CircleDot, ExternalLink, Hammer } from 'lucide-react';
import { cleanBranchName, GIT_WRITE, newIssueUrl, switchLine, type BranchMade, type IssueMade, type ItemGitDraft } from '@lanka/core';
import { api } from '../api.ts';
import { announce } from '../ui/announce.ts';
import { CopyButton } from '../ui/CopyButton.tsx';
import { Field } from '../ui/Field.tsx';
import { Modal } from '../ui/Modal.tsx';
import { Pill } from '../ui/Pill.tsx';
import { useRepoContext } from '../ui/RepoChip.tsx';
import { openImplement } from './ImplementDialog.tsx';
import { Tabs } from '../ui/Tabs.tsx';
import { Loading } from '../ui/Throbber.tsx';

export type ItemGitTab = 'issue' | 'branch';

/** An item: a note, or a diagram shape in it (`<diagram>:<id>`). */
export interface ItemGitTarget {
  canvasId: string;
  nodeId: string;
  shape?: string;
  tab?: ItemGitTab;
}

let open: ItemGitTarget | undefined;
const subs = new Set<() => void>();
const show = (t?: ItemGitTarget) => {
  open = t;
  for (const f of subs) f();
};
export const openItemGit = (t: ItemGitTarget) => show(t);

export function ItemGitHost() {
  const t = useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => open,
  );
  return t ? <ItemGitDialog key={`${t.canvasId}/${t.nodeId}/${t.shape ?? ''}`} target={t} onClose={() => show(undefined)} /> : null;
}

function ItemGitDialog({ target, onClose }: { target: ItemGitTarget; onClose(): void }) {
  const [draft, setDraft] = useState<ItemGitDraft>();
  const [loadError, setLoadError] = useState<string>();
  const [tab, setTab] = useState<ItemGitTab>(target.tab ?? 'issue');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [issue, setIssue] = useState<IssueMade>();
  const [branch, setBranch] = useState<BranchMade>();

  useEffect(() => {
    let live = true;
    api.itemGit(target.canvasId, target.nodeId, target.shape).then(
      (d) => {
        if (!live) return;
        setDraft(d);
        setTitle(d.issue.title);
        setBody(d.issue.body);
        setName(d.branch.name);
      },
      (err) => live && setLoadError((err as Error).message),
    );
    return () => {
      live = false;
    };
  }, [target.canvasId, target.nodeId, target.shape]);

  if (!draft)
    return (
      <Modal title="Issue and branch" onClose={onClose} width={560}>
        <p className={loadError ? 'form-error' : 'muted'} role={loadError ? 'alert' : 'status'}>
          {loadError ?? <Loading label="Reading…" />}
        </p>
      </Modal>
    );

  const w = draft.words;
  const host = w.host;
  const clean = cleanBranchName(name);
  const newUrl = newIssueUrl({ kind: draft.host.kind, webBase: draft.host.webBase, path: draft.repo }, { title, body });
  const command = branch?.command ?? switchLine(clean ?? name.trim(), false);
  const cannot = draft.why ?? `The project has no write token, so Lanka can't do this on ${host} for you. A project owner can add one on the Git page.`;
  const item = { node: target.nodeId, ...(target.shape ? { shape: target.shape } : {}) };

  const run = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      if (tab === 'issue') {
        const made = await api.createItemIssue(target.canvasId, { ...item, title: title.trim(), body });
        setIssue(made);
        announce(`Opened issue ${made.number} on ${host}`);
      } else {
        const made = await api.createItemBranch(target.canvasId, { ...item, ...(clean !== draft.branch.name ? { name: clean } : {}) });
        setBranch(made);
        announce(made.existed ? `${made.name} was already on ${host}` : `Made ${made.name} on ${host}`);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Issue and branch for “${draft.label}”`} onClose={onClose} width={560}>
      <form className="stack igd" onSubmit={run}>
        <p className="muted small igd-repo">
          {draft.repo} on {host}
        </p>
        {draft.mayImplement && (
          <button
            type="button"
            className="btn small igd-implement"
            onClick={() => {
              onClose();
              openImplement({ canvasId: target.canvasId, nodeId: target.nodeId, ...(target.shape ? { shape: target.shape } : {}) });
            }}
          >
            <Hammer size={13} aria-hidden /> Implement with Claude Code…
          </button>
        )}
        <Tabs<ItemGitTab>
          label="Issue or branch"
          value={tab}
          onChange={(t) => (setTab(t), setError(undefined))}
          items={[
            { id: 'issue', label: 'Issue', ...(draft.issues.length ? { count: draft.issues.length } : {}) },
            { id: 'branch', label: 'Branch' },
          ]}
        />

        {tab === 'issue' ? (
          <>
            {draft.issues.length > 0 && (
              <section aria-label="Issues on this item">
                <p className="small">Already on this item:</p>
                <ul className="igd-issues">
                  {draft.issues.map((i) => (
                    <li key={i.number}>
                      <Pill tone={i.state === 'open' ? 'info' : 'neutral'}>{i.state === 'open' ? 'Open' : 'Closed'}</Pill>
                      <a href={i.url} target="_blank" rel="noreferrer">
                        #{i.number} {i.title}
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {issue ? (
              <div className="git-banner is-ok" role="status">
                <span>
                  Opened #{issue.number} on {host}. {issue.linked ? 'Its link is in the item now.' : (issue.why ?? 'Paste its link into the item.')}
                </span>
                <a className="btn small" href={issue.url} target="_blank" rel="noreferrer">
                  Open <ExternalLink size={13} />
                </a>
              </div>
            ) : (
              <>
                <Field label="Title">
                  <input data-autofocus value={title} onChange={(e) => setTitle(e.target.value)} maxLength={GIT_WRITE.title} required spellCheck />
                </Field>
                <Field label="Body" hint="Keep the link back to the note: it ties the issue to the item.">
                  <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={GIT_WRITE.body} rows={7} />
                </Field>
                {!draft.canWrite && (
                  <p className="git-notice small">
                    {cannot} Copy the text or open {host}'s form, then paste the issue's link into the item.
                  </p>
                )}
              </>
            )}
          </>
        ) : (
          <>
            {branch ? (
              <div className="git-banner is-ok" role="status">
                <span>
                  {branch.existed ? `${branch.name} was already on ${host}.` : `Made ${branch.name} on ${host} from ${draft.branch.from}.`} Switch to it in your copy:
                </span>
                {branch.url && (
                  <a className="btn small" href={branch.url} target="_blank" rel="noreferrer">
                    Open <ExternalLink size={13} />
                  </a>
                )}
              </div>
            ) : (
              <Field label="Branch name" hint={`It ends in lk- and the note's mark, so its ${w.requests} tie back to the item.`} error={name.trim() && !clean ? "Git doesn't accept that name: use letters, digits, dots, dashes, underscores and slashes." : undefined}>
                <input data-autofocus value={name} onChange={(e) => setName(e.target.value)} maxLength={GIT_WRITE.branch} required spellCheck={false} autoComplete="off" />
              </Field>
            )}
            <div className="igd-line">
              <code>{command}</code>
              <CopyButton text={command} name="Copy the git line" />
            </div>
            {!branch && (
              <p className="git-notice small">
                {draft.canWrite ? `Lanka can make it on ${host} from ${draft.branch.from}, or run the line in your copy of the repository and push it.` : `${cannot} Run the line in your copy of the repository and push it.`}
              </p>
            )}
          </>
        )}

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-foot">
          {tab === 'issue' && !issue && !draft.canWrite && (
            <span className="foot-start">
              <CopyButton text={title} label="Copy title" />
              <CopyButton text={body} label="Copy body" />
            </span>
          )}
          <button type="button" className="btn" onClick={onClose}>
            {issue || branch ? 'Done' : 'Cancel'}
          </button>
          {tab === 'issue' &&
            !issue &&
            (draft.canWrite ? (
              <button className="btn primary" disabled={busy || !title.trim()}>
                {busy ? 'Opening…' : `Open issue on ${host}`}
              </button>
            ) : (
              newUrl && (
                <a className="btn primary" href={newUrl} target="_blank" rel="noreferrer">
                  Open {host}'s form <ExternalLink size={13} />
                </a>
              )
            ))}
          {tab === 'branch' && !branch && draft.canWrite && (
            <button className="btn primary" disabled={busy || !clean}>
              {busy ? 'Making…' : `Make it on ${host}`}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

/** "Issue or branch…" for an item, where the project in view links a repository. */
export function ItemGitButton({ canvasId, nodeId, shape }: { canvasId: string; nodeId: string; shape?: string }) {
  const repo = useRepoContext();
  if (!repo) return null;
  return (
    <button type="button" className="btn small lk-item-git" onClick={() => openItemGit({ canvasId, nodeId, ...(shape ? { shape } : {}) })}>
      <CircleDot size={13} aria-hidden /> Issue or branch…
    </button>
  );
}
