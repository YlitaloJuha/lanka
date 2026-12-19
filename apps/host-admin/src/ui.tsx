// The admin page's shared parts: the app's context (notices, the host's status, signing out), loading, routes, dialogs and formats.

import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CircleAlert, CircleCheck, X } from 'lucide-react';
import { CopyButton } from '../../web/src/ui/CopyButton.tsx';
import { Modal } from '../../web/src/ui/Modal.tsx';
import { announce } from '../../web/src/ui/announce.ts';
import { formatDateTime } from '../../web/src/ui/dates.ts';
import { intent, type Intent } from '../../web/src/motion.ts';
import { Gone, remote, SignedOut, type LinkMade, type Status } from './api.ts';

// --- The app ---

export interface Admin {
  status: Status;
  /** The host's status again (after a change that moves it, or to see whether it runs). */
  refresh(): void;
  say(text: string, error?: boolean): void;
  /** Runs a change: a refusal becomes a notice, signing out or a stopped page leaves the screen. True when it went through. */
  act(fn: () => Promise<unknown>): Promise<boolean>;
  /** A setup, recovery or invite link to pass on. */
  showLink(l: Shown): void;
  fail(e: unknown): void;
}

export interface Shown {
  title: string;
  made: LinkMade;
  /** Whoever has both: what they get. */
  what: string;
  code?: boolean;
  warning?: string;
}

export const AdminContext = createContext<Admin | null>(null);
export const useAdmin = () => useContext(AdminContext)!;

/** Signing out and a stopped page are the app's to show; other errors are the screen's. */
export const fatal = (e: unknown) => e instanceof SignedOut || e instanceof Gone;

/** Data for a screen, loaded again by `reload` or when `key` changes. */
export function useLoad<T>(load: () => Promise<T>, key = ''): { data?: T; error?: string; reload(): void } {
  const { fail } = useAdmin();
  // Tagged with the key it was loaded for: another key shows nothing until its own data comes
  const [got, setGot] = useState<{ key: string; data?: T; error?: string }>({ key });
  const [turn, setTurn] = useState(0);
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    let live = true;
    latest
      .current()
      .then((d) => {
        if (live) setGot({ key, data: d });
      })
      .catch((e: unknown) => {
        if (!live) return;
        if (fatal(e)) fail(e);
        else setGot((g) => ({ key, data: g.key === key ? g.data : undefined, error: e instanceof Error ? e.message : String(e) }));
      });
    return () => {
      live = false;
    };
  }, [key, turn, fail]);
  const mine = got.key === key ? got : undefined;
  return { data: mine?.data, error: mine?.error, reload: useCallback(() => setTurn((t) => t + 1), []) };
}

// --- Routes: #/teams, #/teams/<id>, #/people/<id>, #/projects/<id>, #/backups, #/health ---

export type Section = 'overview' | 'requests' | 'settings' | 'teams' | 'people' | 'projects' | 'backups' | 'health';
export const SECTIONS: Section[] = ['teams', 'people', 'projects', 'backups', 'health'];

if (remote) SECTIONS.unshift('overview', 'requests', 'settings');

const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export function useRoute(): { section: Section; id?: string } {
  const read = () => {
    const [section, id] = location.hash.replace(/^#\/?/, '').split('/').map(decode);
    return { section: SECTIONS.includes(section as Section) ? (section as Section) : SECTIONS[0]!, id: id || undefined };
  };
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export const href = (section: Section, id?: string) => `#/${section}${id ? `/${encodeURIComponent(id)}` : ''}`;

// --- Screens ---

/** The island's head: where you are and what you can do here. */
export function PageHead({ title, crumb, children }: { title: string; crumb?: { label: string; to: string }; children?: ReactNode }) {
  return (
    <header className="page-head">
      <h1>
        {crumb && (
          <>
            <a href={crumb.to}>{crumb.label}</a>
            <span className="crumb-sep" aria-hidden>
              /
            </span>
          </>
        )}
        {title}
      </h1>
      <div className="page-actions">{children}</div>
    </header>
  );
}

export function Block({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="block" aria-label={title}>
      <div className="block-head">
        <h2>{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function Loading({ error }: { error?: string }) {
  return error ? <p className="form-error">{error}</p> : <p className="muted pad-y">Loading…</p>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty-row muted">{children}</p>;
}

// --- Dialogs ---

/** A form in a dialog: its fields, Cancel and the button that does it. Closes when `submit` went through. */
export function FormDialog({
  title,
  ok,
  kind,
  danger,
  submit,
  onClose,
  children,
  disabled,
}: {
  title: string;
  ok: string;
  kind?: Intent;
  danger?: boolean;
  submit(): Promise<unknown>;
  onClose(): void;
  children: ReactNode;
  disabled?: boolean;
}) {
  const { fail } = useAdmin();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // A refusal shows in the dialog: a notice would sit under it, out of reach
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || disabled) return;
    setBusy(true);
    setError(undefined);
    try {
      await submit();
      onClose();
    } catch (err) {
      if (fatal(err)) fail(err);
      else setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={title} onClose={() => { if (!busy) onClose(); }}>
      <form className="form" onSubmit={(e) => void send(e)} aria-busy={busy}>
        {children}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <footer className="modal-foot">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={`btn ${danger ? 'danger' : 'primary'}`} disabled={busy || disabled} {...(kind ? intent(kind) : {})}>
            {ok}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

/** A link and its password to pass on, shown once. */
export function LinkDialog({ shown, urlNote, onClose }: { shown: Shown; urlNote?: string; onClose(): void }) {
  return (
    <Modal title={shown.title} onClose={onClose} width={520}>
      {shown.warning && <p className="warn-note" role="alert">{shown.warning}</p>}
      <div className="secret">
        <span className="secret-label">Link</span>
        <code>{shown.made.link}</code>
        <CopyButton text={shown.made.link} name="Copy the link" />
      </div>
      <div className="secret">
        <span className="secret-label">{shown.code ? 'Code' : 'Password'}</span>
        <code>{shown.made.password}</code>
        <CopyButton text={shown.made.password} name={shown.code ? 'Copy the code' : 'Copy the password'} />
      </div>
      <p className="muted">
        {shown.what} Valid until {formatDateTime(shown.made.expiresAt)}.{' '}
        {shown.code ? 'Lanka won’t show this one-time code again.' : 'Share the link and password separately, for example by chat and phone. Lanka won’t show the password again.'}
      </p>
      {urlNote && <p className="warn-note">{urlNote}</p>}
      <footer className="modal-foot">
        <button className="btn primary" data-autofocus onClick={onClose}>
          Done
        </button>
      </footer>
    </Modal>
  );
}

// --- Notices ---

export interface Notice {
  id: number;
  text: string;
  error: boolean;
}

export function Notices({ list, close }: { list: Notice[]; close(id: number): void }) {
  return (
    <div className="notices">
      {list.map((n) => (
        <div key={n.id} className={`notice${n.error ? ' is-error' : ''}`}>
          {n.error ? <CircleAlert size={16} /> : <CircleCheck size={16} />}
          <span>{n.text}</span>
          <button className="icon" title="Dismiss" onClick={() => close(n.id)}>
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function useNotices() {
  const [list, setList] = useState<Notice[]>([]);
  const next = useRef(1);
  const close = useCallback((id: number) => setList((l) => l.filter((n) => n.id !== id)), []);
  const say = useCallback(
    (text: string, error = false) => {
      const id = next.current++;
      setList((l) => [...l.slice(-2), { id, text, error }]);
      announce(text, error ? 'assertive' : 'polite');
      setTimeout(() => close(id), error ? 8000 : 4000);
    },
    [close],
  );
  return { list, say, close };
}

// --- Formats ---

export const when = (iso?: string | null) => (iso ? formatDateTime(iso) : '–');

export function bytes(n: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let u = 0;
  while (v >= 1000 && u < units.length - 1) {
    v /= 1000;
    u++;
  }
  return `${u === 0 ? v : v.toFixed(v < 10 ? 1 : 0)} ${units[u]}`;
}

export function duration(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Owner", "Editor", "Admin": a role as a word. */
export const roleWord = (role: string) => role.charAt(0).toUpperCase() + role.slice(1);
