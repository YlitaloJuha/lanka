// Notifications: mentions, replies, shares, project invites, updates, failed backups, changes to yours, the digest. The bell's popover lists them;
// new ones also pop up as cards at the bottom right.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AtSign, BellRing, Bot, CornerDownRight, Eye, Flag, FolderPlus, GitBranch, HardDriveDownload, History, Milestone, Share2, ShieldAlert, Sparkles, TriangleAlert, UserCheck, X } from 'lucide-react';
import { NOTIFY_LEVELS, markNotificationsRead, notificationsOf, type AppNotification, type NotifyLevel, type ProjectInfo } from '@lanka/core';
import { isChatInView } from './chat-in-view.ts';
import { isApp } from '../desktop.ts';
import { meDoc, useMeDoc } from '../data/me.ts';
import { useStable } from '../data/project.ts';
import { relativeTime } from '../ui/dates.ts';
import { playOut, useArrivals } from '../motion.ts';
import { desktopBlocked, desktopOn, desktopSupported, setDesktop, showDesktop, testDesktop } from './desktop.ts';
import { levelOf, setDigest, setNotifyLevel, useNotifyPrefs } from './prefs.ts';
import { jingle, setSound, soundOn } from './sound.ts';
import { usePageBox } from '../ui/pageBox.ts';
import { When } from '../ui/Detail.tsx';

const ICON = { mention: AtSign, reply: CornerDownRight, shared: Share2, project: FolderPlus, update: Sparkles, backup: HardDriveDownload, alert: TriangleAlert, admin: ShieldAlert, git: GitBranch, assigned: UserCheck, changed: Flag, digest: History, watch: Eye, agent: BellRing, chat: Bot, milestone: Milestone } as const;

export function describe(n: AppNotification): { title: string; body: string } {
  const d = n.data;
  switch (n.kind) {
    case 'mention':
      return { title: `${d.by} mentioned you in ${d.canvasTitle ?? d.projectName}`, body: d.text ?? '' };
    case 'reply':
      return { title: `${d.by} replied in ${d.canvasTitle ?? d.projectName}`, body: d.text ?? '' };
    case 'shared':
      return { title: `${d.by} shared ${d.canvasTitle} with you`, body: '' };
    case 'project':
      return { title: `${d.by} added you to ${d.projectName}`, body: '' };
    case 'update':
      return { title: `Lanka ${d.label} is available`, body: 'About Lanka' };
    case 'backup':
      return { title: 'A backup failed', body: d.text ?? 'Settings → Backups' };
    case 'alert':
      return { title: d.label ?? 'Lanka needs attention', body: d.text ?? 'Settings → Backups' };
    case 'admin':
      return { title: `${d.by} opened your private canvas ${d.canvasTitle} as an admin`, body: 'Admins can open any canvas; each time is logged.' };
    case 'git':
      return { title: d.label ?? 'The Git board needs attention', body: d.projectName ? `${d.projectName} → Git` : 'Git' };
    case 'assigned':
      return { title: d.count && d.count > 1 ? `${d.by} made you owner of ${d.text ?? `${d.count} items`}` : `${d.by} made you owner of “${d.text ?? 'an item'}”`, body: [d.also?.join(', '), d.canvasTitle].filter(Boolean).join(' · ') };
    case 'changed':
      return d.count && d.count > 1
        ? { title: `${d.count} notes changed on ${d.canvasTitle ?? 'a canvas'}, the latest by ${d.by}`, body: d.text ?? '' }
        : { title: `${d.by} changed ${d.canvasTitle ?? 'a canvas'}`, body: d.text ?? '' };
    case 'digest':
      return { title: `What changed since you last looked: ${d.projectName || 'your canvases'}`, body: d.text ?? '' };
    case 'watch':
      return { title: `${d.by ?? 'Your agent'}: ${d.text ?? 'a report'}`, body: d.canvasTitle ? `About ${d.canvasTitle} · Assistant → Watching` : 'Assistant → Watching' };
    case 'agent':
      if (d.limit) return { title: `${d.by ?? 'Your agent'} hit its usage limit`, body: 'Your message stays in the chat' };
      if (d.approval) return { title: `${d.by ?? 'Your agent'} asks for your OK`, body: `${d.text ?? 'A step'}: Allow or Deny in its chat` };
      return { title: `${d.by ?? 'Your agent'} needs you in Claude Code`, body: d.text ?? 'Go to its Terminal window' };
    case 'chat':
      return { title: `${d.by ?? 'Your agent'} answered you`, body: 'Assistant' };
    case 'milestone':
      return { title: `${d.label ?? 'A milestone'} ${d.text ?? 'changed'}`, body: [d.projectName, d.by && d.by !== 'Git' ? `by ${d.by}` : ''].filter(Boolean).join(' · ') };
    default:
      return { title: d.text ?? 'Notification', body: d.canvasTitle ?? '' };
  }
}

export type Notifications = ReturnType<typeof workspaceInbox>;

/** Notifications for the whole session, from the person's doc (the engine writes them there): the list, the unread
 *  count, cards for new ones, sound and desktop alerts. */
export function useNotifications(onOpen: (n: AppNotification) => void) {
  const doc = useMeDoc();
  const all = useStable(doc ? notificationsOf(doc) : []);
  const [toastIds, setToastIds] = useState<string[]>([]);
  const toasts = useMemo(() => toastIds.flatMap((id) => all.find((x) => x.id === id) ?? []), [toastIds, all]);
  /** What was there already: only notices that come after it are news. */
  const known = useRef<Set<string>>(undefined);
  const opener = useRef(onOpen);
  opener.current = onOpen;

  useEffect(() => {
    if (!doc) return;
    if (!known.current) {
      known.current = new Set(all.map((n) => n.id));
      return;
    }
    const fresh = all.filter((n) => !known.current!.has(n.id) && !n.read);
    for (const n of all) known.current.add(n.id);
    for (const n of fresh) {
      const item: AppNotification = { id: n.id, kind: n.kind, at: n.at, data: n.data, read: false };
      // An answer in the agent chat you're looking at: already seen
      if (n.kind === 'chat' && isChatInView(n.data.chatId)) {
        markNotificationsRead(doc, [n.id]);
        continue;
      }
      setToastIds((list) => [n.id, ...list.filter((x) => x !== n.id)].slice(0, 3));
      if (!document.hidden) jingle();
      const { title, body } = describe(item);
      showDesktop(title, body, () => opener.current(item));
    }
  }, [doc, all]);

  const dismiss = useCallback((id: string) => setToastIds((list) => list.filter((x) => x !== id)), []);

  const pick = (n: AppNotification) => {
    dismiss(n.id);
    const d = meDoc();
    if (!n.read && d) markNotificationsRead(d, [n.id]);
    onOpen(n);
  };

  return { items: all, toasts, pick, dismiss };
}

/** App notices (e.g. backups or agent prompts) stay visible everywhere. Read only the active inbox. */
export function workspaceInbox(notes: ReturnType<typeof useNotifications>, includes: (data: AppNotification['data']) => boolean) {
  const items = notes.items.filter(({ data }) => (!data.canvasId && !data.projectId) || includes(data));
  const unread = items.filter((n) => !n.read);
  const readAll = () => {
    const d = meDoc();
    if (d) markNotificationsRead(d, unread.map((n) => n.id));
  };
  return { items: items.slice(0, 50), unread: unread.length, pick: notes.pick, readAll };
}

/** The bell popover's header action. */
export function MarkAllRead({ notes }: { notes: Notifications }) {
  if (!notes.unread) return null;
  return (
    <button className="btn small ghost" onClick={notes.readAll}>
      Mark all read
    </button>
  );
}

/** On top of the window, where it's found: the switch for notifications on the computer, and a test. */
function SystemNotifications() {
  const [on, setOn] = useState(desktopOn);
  const [blocked, setBlocked] = useState(desktopBlocked);
  const [cantShow, setCantShow] = useState(false);
  return (
    <div className="bell-system">
      <label className="check">
        <input
          type="checkbox"
          checked={on}
          disabled={blocked}
          onChange={(e) =>
            void setDesktop(e.target.checked).then((now) => {
              setOn(now);
              setBlocked(desktopBlocked());
            })
          }
        />
        System notifications
      </label>
      {on && (
        <button type="button" className="btn small" onClick={() => setCantShow(!testDesktop())}>
          Send a test
        </button>
      )}
      <p className="muted small">
        {cantShow
          ? 'This browser shows them only to apps installed on it, so Lanka can’t show them here.'
          : blocked
            ? 'Your browser blocks them for this site. Allow notifications in its site settings, then reload.'
            : on
              ? `They show on your computer while Lanka isn't in front. Nothing appears on a test? Allow ${isApp() ? 'Lanka' : 'your browser'} in your computer's notification settings.`
              : 'Get them on your computer while Lanka isn’t in front.'}
      </p>
    </div>
  );
}

/** The bell's popover: the system switch, newest first, then the other settings. */
export function NotificationsList({ notes, projects = [] }: { notes: Notifications; projects?: ProjectInfo[] }) {
  const [sound, setSoundState] = useState(soundOn);
  const prefs = useNotifyPrefs();
  const mine = projects;
  const list = useArrivals<HTMLDivElement>(notes.items.map((n) => n.id));
  return (
    <div className="bell-window" ref={list}>
      {desktopSupported() && <SystemNotifications />}
      {notes.items.length === 0 ? (
        <p className="bell-empty">Nothing yet. Mentions, replies, shares and changes to what you own show up here.</p>
      ) : (
        <ul className="bell-list">
          {notes.items.map((n) => {
            const Icon = ICON[n.kind as keyof typeof ICON] ?? Flag;
            const { title, body } = describe(n);
            return (
              <li key={n.id} data-arrive={n.id}>
                <button
                  className={n.read ? '' : 'is-unread'}
                  onClick={() => notes.pick(n)}
                  aria-label={`${n.read ? '' : 'Unread: '}${title}${body ? `. ${body}` : ''}. ${relativeTime(n.at)}`}
                >
                  <Icon size={14} className="bell-icon" />
                  <span className="bell-text">
                    <span className="bell-title">{title}</span>
                    {body && <span className="bell-body">{body}</span>}
                    <When className="bell-when" at={n.at} tabbable={false} />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="bell-settings">
        {mine.length > 0 && (
          <div className="bell-levels" role="group" aria-label="Notifications per project">
            <span className="bell-levels-head">Per project</span>
            {mine.map((p) => (
              <label key={p.id} className="bell-level">
                <span>{p.name}</span>
                <select value={levelOf(prefs, p.id)} disabled={!prefs} onChange={(e) => void setNotifyLevel(p.id, e.target.value as NotifyLevel).catch(() => {})} aria-label={`Notifications from ${p.name}`}>
                  {NOTIFY_LEVELS.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        )}
        <label className="check bell-desktop" title="Once a day, a note per project: what others changed on canvases you can open since you last looked">
          <input type="checkbox" checked={prefs?.digest ?? true} disabled={!prefs} onChange={(e) => void setDigest(e.target.checked).catch(() => {})} />
          Daily digest of what changed
        </label>
        <label className="check bell-desktop">
          <input
            type="checkbox"
            checked={sound}
            onChange={(e) => {
              setSound(e.target.checked);
              setSoundState(e.target.checked);
              if (e.target.checked) jingle();
            }}
          />
          Play a sound for new notifications
        </label>
      </div>
    </div>
  );
}

/** Cards for new notifications, at the page's top right (never over the panel). */
export function Toasts({ notes }: { notes: ReturnType<typeof useNotifications> }) {
  const page = usePageBox(notes.toasts.length > 0);
  if (notes.toasts.length === 0) return null;
  return (
    <div className="toasts" aria-live="polite" style={page && { top: page.top + 12, right: page.right + 12, bottom: 'auto', maxWidth: page.width - 24 }}>
      {notes.toasts.map((n) => (
        <Toast key={n.id} n={n} onPick={() => notes.pick(n)} onDismiss={() => notes.dismiss(n.id)} />
      ))}
    </div>
  );
}

const SHOW_MS = 7000;

/** One in-app card; fades after a while, but not while hovered or while Lanka is in the background. */
function Toast({ n, onPick, onDismiss }: { n: AppNotification; onPick(): void; onDismiss(): void }) {
  const card = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState(false);
  const [visible, setVisible] = useState(!document.hidden);
  useEffect(() => {
    const on = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  useEffect(() => {
    if (hover || !visible) return;
    const t = setTimeout(() => playOut(card.current, onDismiss), SHOW_MS);
    return () => clearTimeout(t);
  }, [hover, visible, onDismiss]);

  const Icon = ICON[n.kind as keyof typeof ICON] ?? Flag;
  const { title, body } = describe(n);
  return (
    <div ref={card} className="toast" role="status" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <button className="toast-main" onClick={onPick}>
        <span className="toast-icon">
          <Icon size={14} />
        </span>
        <span className="toast-text">
          <span className="toast-title">{title}</span>
          {body && <span className="toast-body">{body}</span>}
        </span>
      </button>
      <button className="icon toast-close" title="Dismiss" onClick={() => playOut(card.current, onDismiss)}>
        <X size={13} />
      </button>
    </div>
  );
}
