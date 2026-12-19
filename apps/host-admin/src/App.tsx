// The admin page's frame: signing in with the link's token, the first admin on a new host, then the sidebar and the island.

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Activity, Archive, FolderKanban, Inbox as InboxIcon, Settings, LayoutDashboard, LogOut, UserRound, Users } from 'lucide-react';
import { Logo, Wordmark } from '../../web/src/ui/Logo.tsx';
import { ConfirmHost } from '../../web/src/ui/confirm.tsx';
import { CopyButton } from '../../web/src/ui/CopyButton.tsx';
import { Field } from '../../web/src/ui/Field.tsx';
import { intent } from '../../web/src/motion.ts';
import { Gone, Replaced, adminToken, call, context, remote, signIn, signedIn, signOut, watchExpiry, type LinkMade, type Status } from './api.ts';
import { AdminContext, LinkDialog, Notices, fatal, href, useAdmin, useNotices, useRoute, type Admin, type Section, type Shown } from './ui.tsx';
import { Access, useInbox, type Inbox } from './Access.tsx';
import { SettingsPage } from './Brand.tsx';
import { Overview } from './Overview.tsx';
import { Backups, Health, People, PersonPage, ProjectPage, Projects, TeamPage, Teams } from './sections.tsx';

type Screen = { kind: 'loading' } | { kind: 'signed-out'; why?: string } | { kind: 'gone' } | { kind: 'ready'; status: Status; data: string; version?: string };

const NAV: { section: Section; label: string; icon: ReactNode }[] = [
  { section: 'teams', label: 'Teams', icon: <Users size={16} /> },
  { section: 'people', label: 'People', icon: <UserRound size={16} /> },
  { section: 'projects', label: 'Projects', icon: <FolderKanban size={16} /> },
  { section: 'backups', label: 'Backups', icon: <Archive size={16} /> },
  { section: 'health', label: 'Health', icon: <Activity size={16} /> },
];

if (remote) {
  NAV.unshift({ section: 'overview', label: 'Overview', icon: <LayoutDashboard size={16} /> }, { section: 'requests', label: 'Access requests', icon: <InboxIcon size={16} /> });
  NAV.push({ section: 'settings', label: 'Settings', icon: <Settings size={16} /> });
}

export function App() {
  const [screen, setScreen] = useState<Screen>({ kind: 'loading' });

  const fail = useCallback((e: unknown) => {
    if (e instanceof Replaced) return;
    setScreen(e instanceof Gone ? { kind: 'gone' } : { kind: 'signed-out', why: e instanceof Error ? e.message : undefined });
  }, []);

  useEffect(() => remote ? watchExpiry(fail) : undefined, [fail]);

  const load = useCallback(async () => {
    try {
      const [status, ctx] = await Promise.all([call<Status>('status'), context()]);
      setScreen({ kind: 'ready', status, data: ctx.data, version: ctx.version });
    } catch (e) {
      fail(e);
    }
  }, [fail]);

  const enter = useCallback(async (token: string) => {
    history.replaceState(null, '', location.pathname + href(remote ? 'overview' : 'teams'));
    setScreen({ kind: 'loading' });
    try {
      await signIn(token);
    } catch (e) {
      if (remote || e instanceof Gone || !signedIn()) return fail(e);
    }
    await load();
  }, [load, fail]);

  const leave = () => {
    history.replaceState(null, '', location.pathname);
    setScreen({ kind: 'signed-out' });
    void signOut().catch(() => {
      if (!signedIn()) setScreen({ kind: 'signed-out', why: 'Cleared this tab. The server could not confirm sign-out. Generate a new link to end the previous session.' });
    });
  };

  // The link's token is in the fragment: trade it for a session, then take it out of the address and history. A link opened in a
  // tab already showing the page changes only the fragment.
  useEffect(() => {
    const start = async () => {
      const token = new URLSearchParams(location.hash.slice(1)).get('t');
      if (token) return enter(token);
      if (!signedIn()) return setScreen({ kind: 'signed-out' });
      await load();
    };
    void start();
    const linked = () => {
      if (location.hash.startsWith('#t=')) void start();
    };
    window.addEventListener('hashchange', linked);
    return () => window.removeEventListener('hashchange', linked);
  }, [load, enter]);

  let body: ReactNode;
  if (screen.kind === 'loading') body = <Lone title="Lanka host admin">Loading…</Lone>;
  else if (remote && screen.kind === 'gone')
    body = (
      <Lone title="Can’t reach the host">
        <p>Check your connection and try again.</p>
        <button className="btn primary" onClick={() => location.reload()}>Try again</button>
        {signedIn() && <button className="btn" onClick={leave}>Sign out</button>}
      </Lone>
    );
  else if (remote && screen.kind === 'signed-out') body = <SignIn why={screen.why} enter={enter} />;
  else if (screen.kind === 'gone')
    body = (
      <Lone title="The admin page has stopped">
        <p>
          Run <code>lanka-host admin</code> again on the host’s machine and open the link it prints.
        </p>
      </Lone>
    );
  else if (screen.kind === 'signed-out')
    body = (
      <Lone title="Sign in from the terminal">
        {screen.why && screen.why !== 'Signed out' && <p className="form-error">{screen.why}</p>}
        <p>
          Open the link that <code>lanka-host admin</code> printed on the host’s machine. A link signs in once: press Enter where it runs for a new one.
        </p>
      </Lone>
    );
  else body = <Dashboard screen={screen} refresh={load} fail={fail} leave={leave} />;
  return body;
}

// Keep dialogs, links, passwords and notices inside the signed-in screen. Leaving it discards all of them.
function Dashboard({ screen, refresh, fail, leave }: { screen: Extract<Screen, { kind: 'ready' }>; refresh(): void; fail(e: unknown): void; leave(): void }) {
  const [shown, setShown] = useState<Shown>();
  const { list, say, close } = useNotices();
  const { status } = screen;
  const admin = useMemo<Admin>(() => ({
    status,
    refresh,
    say,
    fail,
    showLink: setShown,
    act: async (fn) => {
      try {
        await fn();
        return true;
      } catch (e) {
        if (fatal(e)) fail(e);
        else say(e instanceof Error ? e.message : String(e), true);
        return false;
      }
    },
  }), [status, refresh, say, fail]);
  return (
    <AdminContext.Provider value={admin}>
      {status.needsFirstAdmin ? <FirstAdmin leave={leave} /> : <Frame {...screen} leave={leave} />}
      {shown && <LinkDialog shown={shown} urlNote={urlNote(status)} onClose={() => setShown(undefined)} />}
      <Notices list={list} close={close} />
      <ConfirmHost />
    </AdminContext.Provider>
  );
}

const command = 'docker compose exec lanka lanka-host admin-link';

function SignIn({ why, enter }: { why?: string; enter(token: string): void }) {
  const [input, setInput] = useState('');
  const [error, setError] = useState<string>();
  return (
    <Lone title="Sign in to host admin">
      <p className="muted">Run this command on the server in your Compose directory.</p>
      <div className="secret">
        <code>{command}</code>
        <CopyButton text={command} name="Copy command" />
      </div>
      <p className="muted">Open the link or paste it below. It works once and expires in 10 minutes. Generating a new link ends the previous session.</p>
      <form className="form" onSubmit={(e) => {
        e.preventDefault();
        const token = adminToken(input);
        if (!token) return setError('Paste the admin code or link for this host.');
        enter(token);
      }}>
        <Field label="Admin code or link">
          <input type="password" autoComplete="one-time-code" value={input} onChange={(e) => setInput(e.target.value)} autoFocus />
        </Field>
        {(error || why) && <p className="form-error" role="alert">{error || why}</p>}
        <button type="submit" className="btn primary large" disabled={!input.trim()} {...intent('join')}>Sign in</button>
      </form>
    </Lone>
  );
}

const urlNote = (s: Status) => (s.urlSet ? undefined : `LANKA_HOST_URL isn’t set, so links start with ${s.url}. Set it to the address people reach the host at, and restart the host.`);

/** A card alone on the frame: signing in, a stopped page, the first admin. */
function Lone({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={remote ? 'admin lone remote' : 'admin lone'}>
      <main className="lone-card">
        <div className="lone-brand">
          <Logo size={28} />
          <Wordmark height={20} />
        </div>
        <h1>{title}</h1>
        {children}
      </main>
    </div>
  );
}

function FirstAdmin({ leave }: { leave(): void }) {
  const { act, refresh, showLink, status } = useAdmin();
  const [name, setName] = useState('');
  const [team, setTeam] = useState('Team');
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    await act(async () => {
      const made = await call<LinkMade & { team: { name: string } }>('firstAdmin', { name: name.trim(), team: team.trim() || 'Team' });
      showLink({ title: `${name.trim()} is the host’s admin`, made, what: `Open the link in Lanka on ${name.trim()}’s computer and enter the password to join ${made.team.name} as the first admin.` });
      refresh();
    });
    setBusy(false);
  };
  return (
    <Lone title="Set up this host">
      <p className="muted">Create the first admin account and team. You’ll get a setup link and password to connect the admin’s computer.</p>
      {!status.urlSet && <p className="warn-note">{urlNote(status)}</p>}
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void make();
        }}
      >
        <Field label="Their name">
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={200} />
        </Field>
        <Field label="The first team">
          <input value={team} onChange={(e) => setTeam(e.target.value)} maxLength={200} />
        </Field>
        <button type="submit" className="btn primary large" disabled={busy || !name.trim()} {...intent('create')}>
          Make the first admin
        </button>
      </form>
      {remote && <button className="btn" onClick={leave}>Sign out</button>}
    </Lone>
  );
}

function Frame({ status, data, version, leave }: { status: Status; data: string; version?: string; leave(): void }) {
  const route = useRoute();
  const inbox = useInbox(route.section === 'requests');
  const pending = inbox.data?.requests.length ?? 0;
  const { refresh } = useAdmin();
  // The host may start or stop while the page is open
  useEffect(() => {
    if (remote) return; // Background requests would keep an idle session alive.
    const t = setInterval(refresh, 15_000);
    return () => clearInterval(t);
  }, [refresh]);
  return (
    <div className={remote ? 'admin frame remote' : 'admin frame'}>
      <nav className="side" aria-label="Host admin">
        <div className="side-brand">
          <Logo size={22} />
          <span>Host admin</span>
        </div>
        <div className="side-rows">
          {NAV.map((n) => (
            <a key={n.section} className={`side-row${route.section === n.section ? ' is-on' : ''}`} href={href(n.section)} aria-current={route.section === n.section ? 'page' : undefined}>
              {n.icon}
              <span>{n.label}</span>
              {n.section === 'requests' && pending > 0 && <small className="inbox-count" aria-hidden>{pending}</small>}
            </a>
          ))}
        </div>
        <div className="side-foot" title={remote ? status.url : data}>
          <span className={`dot${status.running ? ' is-on' : ''}`} aria-hidden />
          <div>
            <div>{status.running ? 'The host is running' : 'The host is stopped'}</div>
            <div className="side-path">{remote ? (version ? `Lanka ${version}` : status.url) : status.running ? data : `Changes go straight to ${data}`}</div>
          </div>
        </div>
        {remote && (
          <button className="btn sign-out" onClick={leave}>
            <LogOut size={14} /> Sign out
          </button>
        )}
      </nav>
      <main className="page">
        {!status.urlSet && <p className="banner">{urlNote(status)}</p>}
        <Screen section={route.section} id={route.id} inbox={inbox} />
      </main>
    </div>
  );
}

function Screen({ section, id, inbox }: { section: Section; id?: string; inbox: Inbox }) {
  switch (section) {
    case 'overview':
      return <Overview inbox={inbox} />;
    case 'requests':
      return <Access inbox={inbox} />;
    case 'settings':
      return <SettingsPage />;
    case 'teams':
      return id ? <TeamPage key={id} id={id} /> : <Teams />;
    case 'people':
      return id ? <PersonPage key={id} id={id} passwords={inbox.passwords} /> : <People />;
    case 'projects':
      return id ? <ProjectPage key={id} id={id} /> : <Projects />;
    case 'backups':
      return <Backups />;
    case 'health':
      return <Health />;
  }
}
