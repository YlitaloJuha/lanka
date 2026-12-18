import { useLensWay } from './LensBack.tsx';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import type { HocuspocusProvider } from '@hocuspocus/provider';
import type { AppUser, CanvasEntry } from '@lanka/core';
import { DEFAULT_CANVAS_TITLE, metaMap } from '@lanka/core';
import { Canvas } from './Canvas.tsx';
import { useCanvasDoc, useY } from '../collab.ts';
import { Bot, ChevronRight, CloudAlert, CloudOff, Eye, History, Lock, LogIn, Users } from 'lucide-react';
import { CanvasCard } from '../ui/CanvasCard.tsx';
import { relativeTime } from '../ui/dates.ts';
import { Detail, DetailCard } from '../ui/Detail.tsx';
import { PersonCard } from '../ui/PersonAvatar.tsx';
import { api } from '../api.ts';
import { initials, presenceUser, usePeers } from '../presence.ts';
import { CanvasMenu, ExportMenu } from '../projects/ExportMenu.tsx';
import { ShellPortal } from '../shell/context.tsx';
import { CrashPage, ErrorBoundary } from '../ui/ErrorBoundary.tsx';
import { clearQueryParam, useQueryParam } from '../router.ts';
import { usePopArrivals } from '../motion.ts';
import { Loading } from '../ui/Throbber.tsx';
import { hostName, useHostSync, useReadOnlyProject } from '../hosting/host-sync.ts';
import { HostInviteDialog } from '../hosting/HostProject.tsx';
import { currentPerson, useProjects } from '../data/library.ts';

interface Props {
  entry: CanvasEntry;
  me: AppUser;
  onTitleChange(id: string, title: string): void;
  onDelete(): void;
  /** Absent when you can't make canvases. */
  onDuplicate?(): void;
  onTemplate(): void;
  /** A member of the canvas's project: Export offers the whole project. */
  exportProject?: boolean;
}

export function CanvasPage({ entry, me, onTitleChange, onDelete, onDuplicate, onTemplate, exportProject }: Props) {
  const { path } = useLensWay(entry.id);
  const id = entry.id;
  const { conn, status, synced, readOnly } = useCanvasDoc(id, currentPerson()?.id ?? me.id);
  const doc = conn?.doc;
  const awareness = conn?.provider.awareness ?? undefined;
  const meta = doc && metaMap(doc);
  useY(meta);
  const peers = usePeers(awareness);
  const unsaved = useUnsaved(conn?.provider);
  const hosted = useHostSync(entry.projectId);
  const project = useProjects().find((p) => p.id === entry.projectId);
  const projectName = project?.name ?? '';
  const [inviting, setInviting] = useState(false);
  const focusNode = useQueryParam('node');
  const locked = useReadOnlyProject(entry.projectId);
  const viewer = readOnly || entry.myRole === 'viewer' || !!locked;
  const exportRef = useRef<((kind: 'png' | 'pdf', title: string) => Promise<void>) | null>(null);

  useEffect(() => {
    awareness?.setLocalStateField('user', presenceUser(me));
  }, [awareness, me]);

  const title = (meta?.get('title') as string | undefined) ?? '';
  useEffect(() => {
    if (synced && title) onTitleChange(id, title);
  }, [id, synced, title, onTitleChange]);

  // One avatar per person, even with several tabs open
  const people = [...new Map(peers.map((p) => [p.user.id, { ...p.user, agent: p.agent }])).values()].filter((u) => u.id !== me.id);
  const peopleRow = usePopArrivals<HTMLDivElement>(people.map((u) => u.id));

  if (!conn || !doc || !meta || !synced) {
    return (
      <main className="canvas-page">
        <p className="empty-hint"><Loading label={status === 'connected' ? 'Loading…' : `Connecting… (${status})`} /></p>
      </main>
    );
  }

  return (
    <main className="canvas-page" tabIndex={-1}>
      <ShellPortal slot="page">
        {path.map((c) => (
          <Fragment key={c.id}>
            <button type="button" className="crumb" title={`Back to ${c.title}`} onClick={c.go}>
              {c.title}
            </button>
            <ChevronRight size={14} className="crumb-sep" aria-hidden />
          </Fragment>
        ))}
        <TitleInput value={title} disabled={viewer} onCommit={(t) => meta.set('title', t || DEFAULT_CANVAS_TITLE)} />
        <CanvasMenu entry={entry} onDuplicate={onDuplicate} onTemplate={onTemplate} onDelete={onDelete} />
      </ShellPortal>
      <ShellPortal slot="chips">
        {viewer && <span className="head-chip is-note">View only</span>}
        {unsaved ? (
          <SyncChip className="head-chip is-warn" icon={<CloudAlert size={13} aria-hidden />} title="Not saved yet" note={"Lanka can't write this canvas to its folder right now. Your edits are kept, and it keeps trying."}>
            Not saved yet · retrying
          </SyncChip>
        ) : status !== 'connected' ? (
          <SyncChip className="head-chip is-warn" icon={<CloudOff size={13} aria-hidden />} title="Offline" note={"Your edits are kept in this browser and sync when the connection is back, even if you close the tab."}>
            Offline · changes sync later
          </SyncChip>
        ) : locked && locked.why !== 'viewer' ? (
          <SyncChip className="head-chip is-warn" icon={<Lock size={13} aria-hidden />} title="Read-only copy" aside={hostName(locked.host)} note={`${locked.why === 'deleted' ? 'This project was deleted on' : 'You were removed from this project on'} ${hostName(locked.host)}. What you had stays here to read; it no longer syncs. Delete the project when you no longer need it.`}>
            Read-only copy · {locked.why === 'deleted' ? 'deleted on' : 'removed from'} {hostName(locked.host)}
          </SyncChip>
        ) : locked ? (
          <SyncChip className="head-chip" icon={<Eye size={13} aria-hidden />} title="View only" aside={hostName(locked.host)} note={`You are a viewer on ${hostName(locked.host)}: you see every change, and an owner there can let you edit.`}>
            View only
          </SyncChip>
        ) : hosted?.state === 'offline' ? (
          <SyncChip className="head-chip is-warn" icon={<CloudOff size={13} aria-hidden />} title="Host offline" aside={hostName(hosted.host)} note={`Lanka can't reach ${hostName(hosted.host)}. Your edits are kept on this computer and go to the others when it's back.`}>
            {hostName(hosted.host)} offline · changes sync later
          </SyncChip>
        ) : hosted?.state === 'signed-out' ? (
          <SyncChip className="head-chip is-warn" icon={<LogIn size={13} aria-hidden />} title="Signed out" aside={hostName(hosted.host)} note={`Sign in to ${hostName(hosted.host)} in Settings → Accounts. Your edits are kept on this computer meanwhile.`}>
            Signed out of {hostName(hosted.host)} · changes sync after you sign in
          </SyncChip>
        ) : entry.lastEdit ? (
          <Detail tabbable tip={<CanvasCard entry={entry} {...(projectName ? { project: projectName } : {})} />}>
            <span className="head-chip is-quiet">
              <History size={13} aria-hidden /> {relativeTime(entry.lastEdit.at)} · {entry.lastEdit.by}
            </span>
          </Detail>
        ) : null}
      </ShellPortal>
      <ShellPortal slot="actions">
        <div className="people" ref={peopleRow}>
          <WatchEye canvasId={id} />
          {people.map((u) => (
            <Detail key={u.id} tabbable tip={<PersonCard id={u.id} name={u.name} online role={u.agent ? 'AI agent, writing through the API' : 'On this canvas now'} />}>
              <span data-arrive={u.id} className="avatar" style={{ background: u.color }} role="img" aria-label={u.agent ? `${u.name}, AI agent` : u.name}>
                {u.agent ? <Bot size={14} /> : initials(u.name)}
              </span>
            </Detail>
          ))}
        </div>
        <ExportMenu entry={entry} project={exportProject ? entry.projectId : undefined} image={(kind) => exportRef.current?.(kind, title) ?? Promise.resolve()} />
        {hosted && entry.projectId && (
          <button data-intent="join" className="btn small ghost" onClick={() => setInviting(true)} title={`Invite people to ${projectName} on ${hostName(hosted.host)}`}>
            <Users size={13} /> Invite
          </button>
        )}
      </ShellPortal>
      {inviting && entry.projectId && <HostInviteDialog projectId={entry.projectId} name={projectName} onClose={() => setInviting(false)} />}
      <ErrorBoundary resetKey={id} fallback={(e) => <CrashPage error={e} what="This canvas" />}>
        <Canvas
          canvasId={id}
          doc={doc}
          awareness={awareness}
          provider={conn.provider}
          exportRef={exportRef}
          me={me}
          readOnly={viewer}
          canManage={entry.canManage}
          hosted={!!project?.hosted || !!hosted}
          canBreakLocks={(!project?.hosted && !hosted) || project?.hosted?.role === 'owner'}
          peers={peers}
          focusNode={focusNode}
          onFocusedNode={() => clearQueryParam('node')}
          title={title}
        />
      </ErrorBoundary>
    </main>
  );
}

/** The server says this canvas can't be written to disk (stateless `save`). */
function useUnsaved(provider?: HocuspocusProvider): boolean {
  const [unsaved, setUnsaved] = useState(false);
  useEffect(() => {
    if (!provider) return;
    const onMessage = ({ payload }: { payload: string }) => {
      try {
        const m = JSON.parse(payload) as { t?: string; ok?: boolean };
        if (m.t === 'save') setUnsaved(!m.ok);
      } catch {
        // not ours
      }
    };
    provider.on('stateless', onMessage);
    return () => {
      provider.off('stateless', onMessage);
    };
  }, [provider]);
  return unsaved;
}

function TitleInput({ value, disabled, onCommit }: { value: string; disabled: boolean; onCommit(v: string): void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => draft.trim() !== value && onCommit(draft.trim());
  return (
    <input
      className="title-input bare"
      aria-label="Canvas title"
      value={draft}
      disabled={disabled}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

/** A chip in the canvas header about saving or syncing, with what it means in its detail popover. */
function SyncChip({ className, icon, title, aside, note, children }: { className: string; icon: ReactNode; title: string; aside?: string; note: string; children: ReactNode }) {
  return (
    <Detail tabbable tip={<DetailCard icon={icon} title={title} aside={aside}>{note}</DetailCard>}>
      <span className={className} role="status">
        {children}
      </span>
    </Detail>
  );
}

/** Agents watching this canvas for someone: "Watched by Claude for Juha". Fresh on focus and every minute. */
function WatchEye({ canvasId }: { canvasId: string }) {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    const load = () => void api.canvasWatchers(canvasId).then((r) => setNames(r.watchers), () => {});
    load();
    const timer = setInterval(() => !document.hidden && load(), 60_000);
    window.addEventListener('focus', load);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', load);
    };
  }, [canvasId]);
  if (!names.length) return null;
  const text = `Watched by ${names.join(', ')}`;
  return (
    <Detail tabbable tip={<DetailCard icon={<Eye size={13} aria-hidden />} title="Watched" aside={`${names.length} ${names.length === 1 ? 'agent' : 'agents'}`} rows={names.map((n) => ['Agent', n])}>Each tells the one it watches for when this canvas changes.</DetailCard>}>
      <span className="avatar watch-eye" role="img" aria-label={text}>
        <Eye size={14} aria-hidden />
        {names.length > 1 && <span className="watch-eye-count">{names.length}</span>}
      </span>
    </Detail>
  );
}
