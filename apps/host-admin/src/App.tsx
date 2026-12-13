// The admin page's frame: signing in with the link's token, the first admin on a new host, then the sidebar and the island.

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Activity, Archive, FolderKanban, UserRound, Users } from 'lucide-react';
import { Logo, Wordmark } from '../../web/src/ui/Logo.tsx';
import { Field } from '../../web/src/ui/Field.tsx';
import { intent } from '../../web/src/motion.ts';
import { Gone, call, context, signIn, signedIn, type LinkMade, type Status } from './api.ts';
import { AdminContext, LinkDialog, Notices, fatal, href, useAdmin, useNotices, useRoute, type Admin, type Section, type Shown } from './ui.tsx';
import { Backups, Health, People, PersonPage, ProjectPage, Projects, TeamPage, Teams } from './sections.tsx';

type Screen = { kind: 'loading' } | { kind: 'signed-out'; why?: string } | { kind: 'gone' } | { kind: 'ready'; status: Status; data: string };

const NAV: { section: Section; label: string; icon: ReactNode }[] = [
  { section: 'teams', label: 'Teams', icon: <Users size={16} /> },
  { section: 'people', label: 'People', icon: <UserRound size={16} /> },
  { section: 'projects', label: 'Projects', icon: <FolderKanban size={16} /> },
  { section: 'backups', label: 'Backups', icon: <Archive size={16} /> },
  { section: 'health', label: 'Health', icon: <Activity size={16} /> },
];

export function App() {
  const [screen, setScreen] = useState<Screen>({ kind: 'loading' });
  const [shown, setShown] = useState<Shown>();
  const { list, say, close } = useNotices();

  const fail = useCallback((e: unknown) => setScreen(e instanceof Gone ? { kind: 'gone' } : { kind: 'signed-out', why: e instanceof Error ? e.message : undefined }), []);

  const load = useCallback(async () => {
    try {
      const [status, ctx] = await Promise.all([call<Status>('status'), context()]);
      setScreen({ kind: 'ready', status, data: ctx.data });
    } catch (e) {
      if (fatal(e)) fail(e);
      else say(e instanceof Error ? e.message : String(e), true);
    }
  }, [fail, say]);

  // The link's token is in the fragment: trade it for a session, then take it out of the address and history. A link opened in a
  // tab already showing the page changes only the fragment.
  useEffect(() => {
    const start = async () => {
      const token = new URLSearchParams(location.hash.slice(1)).get('t');
      if (token) {
        history.replaceState(null, '', `${location.pathname}#/teams`);
        try {
          await signIn(token);
        } catch (e) {
          if (e instanceof Gone) return setScreen({ kind: 'gone' });
          if (!signedIn()) return setScreen({ kind: 'signed-out', why: e instanceof Error ? e.message : undefined });
        }
      }
      if (!signedIn()) return setScreen({ kind: 'signed-out' });
      await load();
    };
    void start();
    const linked = () => {
      if (location.hash.startsWith('#t=')) void start();
    };
    window.addEventListener('hashchange', linked);
    return () => window.removeEventListener('hashchange', linked);
  }, [load]);

  const status = screen.kind === 'ready' ? screen.status : undefined;
  const admin = useMemo<Admin | null>(
    () =>
      status
        ? {
            status,
            refresh: () => void load(),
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
          }
        : null,
    [status, load, say, fail],
  );

  let body: ReactNode;
  if (screen.kind === 'loading') body = <Lone title="Lanka host admin">Loading…</Lone>;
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
  else if (admin && screen.kind === 'ready')
    body = (
      <AdminContext.Provider value={admin}>{screen.status.needsFirstAdmin ? <FirstAdmin /> : <Frame status={screen.status} data={screen.data} />}</AdminContext.Provider>
    );

  return (
    <>
      {body}
      {admin && shown && (
        <AdminContext.Provider value={admin}>
          <LinkDialog shown={shown} urlNote={urlNote(admin.status)} onClose={() => setShown(undefined)} />
        </AdminContext.Provider>
      )}
      <Notices list={list} close={close} />
    </>
  );
}

const urlNote = (s: Status) => (s.urlSet ? undefined : `LANKA_HOST_URL isn’t set, so links start with ${s.url}. Set it to the address people reach the host at, and restart the host.`);

/** A card alone on the frame: signing in, a stopped page, the first admin. */
function Lone({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="admin lone">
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

function FirstAdmin() {
  const { act, refresh, showLink, status } = useAdmin();
  const [name, setName] = useState('');
  const [team, setTeam] = useState('Team');
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    await act(async () => {
      const made = await call<LinkMade & { team: { name: string } }>('firstAdmin', { name: name.trim(), team: team.trim() || 'Team' });
      showLink({ title: `${name.trim()} is the host’s admin`, made, what: `Open the link in Lanka on ${name.trim()}’s computer and type the password: it gets its account, its own key, and ${made.team.name}.` });
      refresh();
    });
    setBusy(false);
  };
  return (
    <Lone title="Set up this host">
      <p className="muted">No one has an account yet. Make the host’s first admin and its first team; you get a setup link and its password for their computer.</p>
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
    </Lone>
  );
}

function Frame({ status, data }: { status: Status; data: string }) {
  const route = useRoute();
  const { refresh } = useAdmin();
  // The host may start or stop while the page is open
  useEffect(() => {
    const t = setInterval(refresh, 15_000);
    return () => clearInterval(t);
  }, [refresh]);
  return (
    <div className="admin frame">
      <nav className="side" aria-label="Host admin">
        <div className="side-brand">
          <Logo size={22} />
          <span>Host admin</span>
        </div>
        <div className="side-rows">
          {NAV.map((n) => (
            <a key={n.section} className={`side-row${route.section === n.section ? ' is-on' : ''}`} href={href(n.section)} aria-current={route.section === n.section ? 'page' : undefined}>
              {n.icon}
              {n.label}
            </a>
          ))}
        </div>
        <div className="side-foot" title={data}>
          <span className={`dot${status.running ? ' is-on' : ''}`} aria-hidden />
          <div>
            <div>{status.running ? 'The host is running' : 'The host is stopped'}</div>
            <div className="side-path">{status.running ? data : `Changes go straight to ${data}`}</div>
          </div>
        </div>
      </nav>
      <main className="page">
        {!status.urlSet && <p className="banner">{urlNote(status)}</p>}
        <Screen section={route.section} id={route.id} />
      </main>
    </div>
  );
}

function Screen({ section, id }: { section: Section; id?: string }) {
  switch (section) {
    case 'teams':
      return id ? <TeamPage key={id} id={id} /> : <Teams />;
    case 'people':
      return id ? <PersonPage key={id} id={id} /> : <People />;
    case 'projects':
      return id ? <ProjectPage key={id} id={id} /> : <Projects />;
    case 'backups':
      return <Backups />;
    case 'health':
      return <Health />;
  }
}
