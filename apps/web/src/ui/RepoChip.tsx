// Chips for links into the project's linked repository, on any Git host (Git board G4, git-host H3): a pull or merge
// request's state, a commit's or run's CI, a release. One per-project store batches lookups and refreshes on the `repo`
// event; an unknown item, or someone who can't see the board, gets the plain link.

import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { CircleCheck, CircleDot, CircleX, GitCommitHorizontal, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, LoaderCircle, Play, Tag } from 'lucide-react';
import type { CiState, GitWords, RepoLinkSpec, RepoRef } from '@lanka/core';
import { api } from '../api.ts';
import { onHint } from '../data/me.ts';
import { relativeTime } from './dates.ts';
import './repo-chip.css';

/** The project in view, its linked repo (host, web address, path) and the host's words; null where there's none. */
export const RepoContext = createContext<{ projectId: string; link: RepoLinkSpec & { name: string }; words: GitWords } | null>(null);

export const useRepoContext = () => useContext(RepoContext);

// --- One store per project ---

type Entry = RepoRef | null;

class RefStore {
  private projectId: string;
  private refs = new Map<string, Entry>();
  private wanted = new Set<string>();
  private subs = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;
  /** The server said no (not a member): every link stays plain. */
  private closed = false;
  private offEvent?: () => void;

  constructor(projectId: string) {
    this.projectId = projectId;
  }

  peek(key: string): Entry | undefined {
    return this.closed ? null : this.refs.get(key);
  }

  want(key: string) {
    if (this.closed || this.refs.has(key) || this.wanted.has(key)) return;
    this.wanted.add(key);
    this.schedule();
  }

  subscribe = (fn: () => void) => {
    this.subs.add(fn);
    // The board changed: ask again for everything shown
    this.offEvent ??= onHint('repo', (data) => {
      if ((data as { projectId?: string } | undefined)?.projectId !== this.projectId) return;
      for (const k of this.refs.keys()) this.wanted.add(k);
      this.schedule(800);
    });
    return () => {
      this.subs.delete(fn);
      if (!this.subs.size) {
        this.offEvent?.();
        this.offEvent = undefined;
      }
    };
  };

  private schedule(ms = 40) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.fetch(), ms);
  }

  private async fetch() {
    const keys = [...this.wanted].slice(0, 40);
    if (!keys.length) return;
    for (const k of keys) this.wanted.delete(k);
    try {
      const { refs } = await api.repoRefs(this.projectId, keys);
      for (const k of keys) this.refs.set(k, refs[k] ?? null);
    } catch {
      this.closed = true;
    }
    for (const fn of this.subs) fn();
    if (this.wanted.size) this.schedule();
  }
}

const stores = new Map<string, RefStore>();
const storeOf = (projectId: string) => {
  let s = stores.get(projectId);
  if (!s) stores.set(projectId, (s = new RefStore(projectId)));
  return s;
};

/** The item behind a key: undefined while asking, null when unknown. */
export function useRepoRef(projectId: string | undefined, key: string | undefined): Entry | undefined {
  const store = projectId ? storeOf(projectId) : undefined;
  const value = useSyncExternalStore(store?.subscribe ?? noop, () => (store && key ? store.peek(key) : null));
  useEffect(() => {
    if (store && key) store.want(key);
  }, [store, key]);
  return value;
}
const noop = () => () => {};

// --- Looks ---

const CI_TEXT: Record<CiState, string> = { success: 'CI passed', failure: 'CI failed', pending: 'CI running', none: '' };

function KindIcon({ item, size }: { item: RepoRef; size: number }) {
  const p = { size, className: 'rc-kind', 'aria-hidden': true } as const;
  if (item.kind === 'pull')
    return item.state === 'merged' ? <GitMerge {...p} /> : item.state === 'closed' ? <GitPullRequestClosed {...p} /> : item.state === 'draft' ? <GitPullRequestDraft {...p} /> : <GitPullRequest {...p} />;
  if (item.kind === 'issue') return <CircleDot {...p} />;
  if (item.kind === 'commit') return <GitCommitHorizontal {...p} />;
  if (item.kind === 'run') return <Play {...p} />;
  return <Tag {...p} />;
}

const STATE_TEXT = { open: 'open', draft: 'draft', merged: 'merged', closed: 'closed' } as const;

/** "#12 Git board styles · open · CI passed · bea, 7 hours ago" */
export function describeRef(ref: RepoRef): string {
  return [
    ref.title && ref.title !== ref.label ? `${ref.label} ${ref.title}` : ref.label,
    ref.state && STATE_TEXT[ref.state],
    ref.ci && CI_TEXT[ref.ci],
    [ref.author, ref.at && relativeTime(ref.at)].filter(Boolean).join(', '),
  ]
    .filter(Boolean)
    .join(' · ');
}

const tone = (ref: RepoRef) => (ref.ci === 'failure' ? 'is-failure' : ref.state ? `is-${ref.state}` : ref.ci === 'success' ? 'is-success' : ref.ci === 'pending' ? 'is-pending' : '');

/** A pull request's icon by its state. */
export function PullIcon({ state, size = 12 }: { state?: RepoRef['state']; size?: number }) {
  return <KindIcon item={{ key: '', kind: 'pull', title: '', label: '', url: '', ...(state ? { state } : {}) }} size={size} />;
}

export { Ci as CiIcon, CI_TEXT };

function Ci({ ci }: { ci?: CiState }) {
  if (!ci || ci === 'none') return null;
  const p = { size: 12, className: `rc-ci is-${ci} ${ci === 'pending' ? 'lk-spin' : ''}`, 'aria-hidden': true } as const;
  return ci === 'success' ? <CircleCheck {...p} /> : ci === 'failure' ? <CircleX {...p} /> : <LoaderCircle {...p} />;
}

const stop = { onPointerDown: (e: { stopPropagation(): void }) => e.stopPropagation(), onMouseDown: (e: { stopPropagation(): void }) => e.stopPropagation() };

/** A link into the linked repo, in a note. A bare link shows the item ("#12 Git board styles"); a link with its own text keeps it. */
export function RepoChip({ href, refKey, children, bare, className }: { href: string; refKey: string; children: ReactNode; bare: boolean; className?: string }) {
  const ctx = useRepoContext();
  const ref = useRepoRef(ctx?.projectId, refKey);
  if (!ref)
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
        {children}
      </a>
    );
  const text = describeRef(ref);
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={`lk-repo-chip nodrag ${tone(ref)}`} title={text} aria-label={text} {...stop}>
      <KindIcon item={ref} size={12} />
      {bare ? (
        <>
          <span className="rc-label">{ref.label}</span>
          {ref.title && ref.title !== ref.label && <span className="rc-title">{ref.title}</span>}
        </>
      ) : (
        <span className="rc-title">{children}</span>
      )}
      {ref.state && ref.kind === 'pull' && ref.state !== 'open' && <span className="rc-state">{STATE_TEXT[ref.state]}</span>}
      <Ci ci={ref.ci} />
    </a>
  );
}

