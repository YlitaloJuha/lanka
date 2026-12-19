// One workspace per host and team. The local library remains the source of every deep link.
import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, ChevronsLeft, Laptop, Layers, Plus, Users } from 'lucide-react';
import type { AppNotification, CanvasEntry, HostAccountInfo, ProjectInfo, TeamMember } from '@lanka/core';
import { api } from '../api.ts';
import { onHint } from '../data/me.ts';
import { Modal } from '../ui/Modal.tsx';
import { Loading } from '../ui/Throbber.tsx';
import { initials } from '../presence.ts';
import { canvasPath, navigate, projectPath } from '../router.ts';
import { ShellPortal } from './context.tsx';
import { BadgeMark } from './BadgeMark.tsx';

interface Space {
  key: string;
  name: string;
  host?: string;
  logo?: string;
  directory?: { accountId: string; userId: string; teamId: string };
  projects: ProjectInfo[];
  canvases: CanvasEntry[];
  unread: number;
}

const LOCAL = 'local';
const keyFor = (host: string, team: string) => JSON.stringify([host, team]);
const address = (host: string) => host.replace(/^https?:\/\//, '');

const nameOf = (s: Space) => s.host ? s.name + ' on ' + address(s.host) : s.name;

function groupSpaces(accounts: HostAccountInfo[], projects: ProjectInfo[], canvases: CanvasEntry[], notifications: AppNotification[]) {
  const local: Space = { key: LOCAL, name: 'Local', projects: [], canvases: [], unread: 0 };
  const spaces = new Map([[LOCAL, local]]);
  const byProject = new Map<string, Space>();
  const byCanvas = new Map<string, Space>();
  for (const { host, teams, id: accountId, userId } of accounts) {
    for (const team of teams ?? []) {
      const key = keyFor(host, team.id);
      const directory = { accountId, userId, teamId: team.id };
      spaces.set(key, { key, host, name: team.name, logo: team.logo, directory, projects: [], canvases: [], unread: 0 });
    }
  }
  for (const project of projects) {
    let space = local;
    if (project.hosted) {
      const { host, teamId, team } = project.hosted;
      // A cached project from an earlier engine has a name only. Match it on its own host if unambiguous.
      const matches = !teamId && team ? [...spaces.values()].filter((s) => s.host === host && s.name === team) : [];
      const key = teamId ? keyFor(host, teamId) : matches.length === 1 ? matches[0]!.key : JSON.stringify([host, null, team]);
      space = spaces.get(key) ?? { key, host, name: team ?? address(host), projects: [], canvases: [], unread: 0 };
      spaces.set(key, space);
    }
    space.projects.push(project);
    byProject.set(project.id, space);
  }
  for (const c of canvases) {
    const space = byProject.get(c.projectId ?? '') ?? local;
    space.canvases.push(c);
    byCanvas.set(c.id, space);
  }
  for (const { read, data } of notifications) {
    if (read) continue;
    const space = byCanvas.get(data.canvasId ?? '') ?? byProject.get(data.projectId ?? '');
    if (space) space.unread++;
  }
  return { spaces, local, byProject, byCanvas };
}

/** Memberships can change even when no project arrived, e.g. accepting a team-only invitation. */
function useAccounts(managing: string) {
  const [accounts, setAccounts] = useState<HostAccountInfo[]>();
  useEffect(() => {
    let revision = 0;
    const refresh = () => {
      const mine = ++revision;
      void api.accounts().then(({ accounts }) => {
        if (mine === revision) setAccounts(accounts);
      }, () => {
        if (mine === revision) setAccounts((previous) => previous ?? []);
      });
    };
    refresh();
    const off = onHint('library', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      revision++;
      off();
      window.removeEventListener('focus', refresh);
    };
  }, [managing]);
  return accounts;
}

export function useWorkspaces(user: string, managing: string, projects: ProjectInfo[], canvases: CanvasEntry[], notifications: AppNotification[], projectId?: string, canvasId?: string) {
  const accounts = useAccounts(managing);
  const { spaces, local, byProject, byCanvas } = useMemo(() => groupSpaces(accounts ?? [], projects, canvases, notifications), [accounts, projects, canvases, notifications]);
  const key = 'lanka.workspace:' + user;
  const [selected, setSelected] = useState(() => localStorage.getItem(key) ?? LOCAL);
  const [hidden, setHidden] = useState(() => localStorage.getItem('lanka.workspacesHidden') === '1');
  const routed = (byCanvas.get(canvasId ?? '') ?? byProject.get(projectId ?? ''))?.key;
  const active = spaces.get(routed ?? selected) ?? local;
  useEffect(() => {
    if (!routed) return;
    setSelected(routed);
    localStorage.setItem(key, routed);
    if (canvasId) localStorage.setItem(key + ':' + routed, canvasId);
  }, [key, routed, canvasId]);
  const open = (space: Space) => {
    setSelected(space.key);
    localStorage.setItem(key, space.key);
    const last = localStorage.getItem(key + ':' + space.key);
    const first = space.projects[0];
    if (last && byCanvas.get(last) === space) navigate(canvasPath(last));
    else navigate(first && space.host ? projectPath(first.id, 'features') : '/');
  };
  const toggle = () => {
    localStorage.setItem('lanka.workspacesHidden', hidden ? '0' : '1');
    setHidden(!hidden);
  };
  const includes = ({ canvasId, projectId }: { canvasId?: string; projectId?: string }) =>
    (byCanvas.get(canvasId ?? '') ?? byProject.get(projectId ?? '')) === active;
  const restoring = !accounts && !routed && selected !== LOCAL;
  const destinations = [...spaces.values()].map((s) => ({ key: s.key, label: nameOf(s), projects: s.projects }));
  const labelForCanvas = (id: string) => {
    const space = byCanvas.get(id);
    return space && spaces.size > 1 ? nameOf(space) : undefined;
  };
  return { spaces: [...spaces.values()], active, open, hidden, toggle, includes, restoring, destinations, labelForCanvas };
}

function WorkspaceIcon({ space }: { space: Space }) {
  return (
    <span className={space.host ? 'ws-tile' : 'ws-tile ws-local'} aria-hidden>
      {!space.host ? <Laptop size={21} /> : space.logo?.startsWith('data:image/png;base64,') ? <img alt="" src={space.logo} /> : initials(space.name)}
    </span>
  );
}

export function WorkspaceRail({ spaces, active, open, toggle }: ReturnType<typeof useWorkspaces>) {
  return (
    <nav className="workspaces" aria-label="Workspaces">
      <div className="ws-list">
        {spaces.map((s) => {
          const label = nameOf(s);
          return (
            <button
              type="button"
              className="ws-choice"
              aria-label={label}
              aria-description={s.unread ? s.unread + ' unread' : undefined}
              aria-pressed={active === s}
              title={label}
              key={s.key}
              onClick={() => open(s)}
            >
              <WorkspaceIcon space={s} />
              <BadgeMark badge={s.unread} />
            </button>
          );
        })}
        <button type="button" className="ws-choice" title="Add workspace" aria-label="Add workspace" onClick={() => navigate('/join')}>
          <span className="ws-tile ws-add"><Plus size={19} aria-hidden /></span>
        </button>
      </div>
      <button type="button" className="icon" title="Hide workspaces" aria-label="Hide workspaces" aria-expanded="true" onClick={toggle}>
        <ChevronsLeft size={16} aria-hidden />
      </button>
    </nav>
  );
}

export function WorkspaceHome({ space }: { space: Space }) {
  return (
    <div className="ws-home">
      <ShellPortal slot="page"><span className="shell-head-title">Workspace</span></ShellPortal>
      <ShellPortal slot="actions">
        <button type="button" className="btn quiet" onClick={() => navigate('/settings/accounts')}>Manage account</button>
      </ShellPortal>
      <WorkspaceIcon space={space} />
      <h1>{space.name}</h1>
      <p className="muted">{address(space.host!)}</p>
      {space.projects.length ? (
        <div className="ws-projects">
          {space.projects.map((p) => (
            <button type="button" key={p.id} className="btn" onClick={() => navigate(projectPath(p.id, 'features'))}>
              <Layers size={16} aria-hidden />
              <span>{p.name}</span>
              <ChevronRight size={14} aria-hidden />
            </button>
          ))}
        </div>
      ) : (
        <p>Ask a teammate to add you to a project, or publish a project from Local.</p>
      )}
    </div>
  );
}

export function WorkspacePeople({ space }: { space: Space }) {
  const [open, setOpen] = useState(false);
  if (!space.directory) return null;
  return (
    <>
      <button type="button" className="nav-row" aria-label="Workspace members" title="Workspace members" onClick={() => setOpen(true)}>
        <Users size={15} className="nav-icon" /> <span className="nav-label">Members</span>
      </button>
      {open && <MemberDirectory {...space.directory} workspace={nameOf(space)} onClose={() => setOpen(false)} />}
    </>
  );
}

function MemberDirectory({ accountId, teamId, userId, workspace, onClose }: NonNullable<Space['directory']> & { workspace: string; onClose(): void }) {
  const [members, setMembers] = useState<TeamMember[]>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  useEffect(() => {
    let live = true;
    setError(undefined);
    void api.teamMembers(accountId, teamId).then(
      (r) => { if (live) setMembers(r.members); },
      (e: Error) => { if (live) setError(e.message); },
    );
    return () => { live = false; };
  }, [accountId, teamId, attempt]);
  const shown = members?.filter((m) => m.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Modal title="Workspace members" width={460} onClose={onClose}>
      <div className="stack">
        <strong>{workspace}</strong>
        <input type="search" data-autofocus aria-label="Find a member" placeholder="Find a member" value={query} onChange={(e) => setQuery(e.target.value)} />
        {error ? (
          <div>
            <p className="form-error" role="alert">{error}</p>
            <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
          </div>
        ) : !shown ? <Loading /> : !shown.length ? <p className="muted">No matching members.</p> : (
          <ul className="ws-people" aria-label="Members">
            {shown.map((m) => (
              <li key={m.id}>
                <span aria-hidden>{initials(m.name)}</span>
                <span>{m.name}{m.id === userId && ' (you)'}</span>
                <span className="muted">{m.role === 'admin' ? 'Admin' : 'Member'}</span>
              </li>
            ))}
          </ul>
        )}
        <span className="muted small">Project access is managed separately.</span>
      </div>
    </Modal>
  );
}
