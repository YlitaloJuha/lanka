// The admin page's screens: teams, people and projects (each a list and a page), backups and health.

import { useState, type ReactNode } from 'react';
import { Archive, Link2, Plus, RefreshCw, RotateCcw, Trash2, UserPlus } from 'lucide-react';
import { TeamLogo } from './Brand.tsx';
import { Updates } from './Updates.tsx';
import { Field } from '../../web/src/ui/Field.tsx';
import { askConfirm } from '../../web/src/ui/confirm.tsx';
import { intent } from '../../web/src/motion.ts';
import { call, context, remote, restore, type Backup, type Device, type Health as HealthReport, type Invite, type InviteMade, type LastBackup, type LinkMade, type Member, type Person, type Project, type Team } from './api.ts';
import { Block, Empty, FormDialog, Loading, PageHead, bytes, duration, href, plural, roleWord, useAdmin, useLoad, when, type Section as SectionName } from './ui.tsx';

const go = (section: SectionName, id?: string) => (location.hash = href(section, id));

/** A row that opens a page: its first cell is the link (keys and screen readers), the whole row takes a click. */
function LinkRow({ to, cells }: { to: string; cells: ReactNode[] }) {
  return (
    <tr className="is-link" onClick={(e) => !(e.target as Element).closest('a,button') && (location.hash = to)}>
      <td>
        <a href={to}>{cells[0]}</a>
      </td>
      {cells.slice(1).map((c, i) => (
        <td key={i}>{c}</td>
      ))}
    </tr>
  );
}

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="table-scroll">
      <table className="list">
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function NameDialog({ title, ok, start = '', submit, onClose }: { title: string; ok: string; start?: string; submit(name: string): Promise<unknown>; onClose(): void }) {
  const [name, setName] = useState(start);
  return (
    <FormDialog title={title} ok={ok} kind={start ? undefined : 'create'} disabled={!name.trim() || name.trim() === start} submit={() => submit(name.trim())} onClose={onClose}>
      <Field label="Name">
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} data-autofocus />
      </Field>
    </FormDialog>
  );
}

const inviteWhat = (i: Invite, projects: Project[]) => {
  if (!i.projectId) return 'Team';
  return `${roleWord(i.role ?? 'editor')} of ${projects.find((p) => p.id === i.projectId)?.name ?? i.projectId}`;
};

function Invites({ list, projects, revoke }: { list: Invite[]; projects: Project[]; revoke(i: Invite): void }) {
  if (list.length === 0) return <Empty>No live invite links.</Empty>;
  return (
    <Table head={['Joins', 'Uses left', 'Until', '']}>
      {list.map((i) => (
        <tr key={i.id}>
          <td>{inviteWhat(i, projects)}</td>
          <td>{i.usesLeft}</td>
          <td>{when(i.expiresAt)}</td>
          <td className="row-buttons">
            <button className="btn small" onClick={() => revoke(i)}>
              Revoke
            </button>
          </td>
        </tr>
      ))}
    </Table>
  );
}

/** Role, days and uses for an invite link; `projects` offers a project of the team (a team invite needs none). */
function InviteDialog({ title, projects, submit, onClose }: { title: string; projects?: Project[]; submit(a: Record<string, unknown>): Promise<unknown>; onClose(): void }) {
  const [project, setProject] = useState('');
  const [role, setRole] = useState('editor');
  const [days, setDays] = useState('7');
  const [uses, setUses] = useState('1');
  const forProject = !projects || project !== '';
  return (
    <FormDialog title={title} ok="Make the link" kind="create" submit={() => submit({ project: project || undefined, role: forProject ? role : undefined, days, uses })} onClose={onClose}>
      {projects && (
        <Field label="Joins" hint="Choose the team alone or include a project and assign a role.">
          <select value={project} onChange={(e) => setProject(e.target.value)} data-autofocus>
            <option value="">The team only</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                The team and {p.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      {forProject && (
        <Field label="Role">
          <select value={role} onChange={(e) => setRole(e.target.value)} data-autofocus={projects ? undefined : true}>
            <option value="editor">Editor</option>
            <option value="viewer">Viewer (reads only)</option>
          </select>
        </Field>
      )}
      <div className="form-pair">
        <Field label="Works for (days)" hint="1 to 30">
          <input type="number" min={1} max={30} value={days} onChange={(e) => setDays(e.target.value)} />
        </Field>
        <Field label="People who can use it" hint="1 to 100">
          <input type="number" min={1} max={100} value={uses} onChange={(e) => setUses(e.target.value)} />
        </Field>
      </div>
    </FormDialog>
  );
}

// --- Teams ---

export function Teams() {
  const { say } = useAdmin();
  const teams = useLoad(() => call<{ teams: Team[] }>('teams.list'));
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHead title="Teams">
        <button className="btn primary" onClick={() => setAdding(true)}>
          <Plus size={14} />
          New team
        </button>
      </PageHead>
      <div className="page-body">
        <p className="lead muted">A team’s people share its projects. Team admins manage their team’s people, projects and invites from Lanka.</p>
        {!teams.data ? (
          <Loading error={teams.error} />
        ) : teams.data.teams.length === 0 ? (
          <Empty>No teams yet.</Empty>
        ) : (
          <Table head={['Name', 'People', 'Projects', 'Team admins']}>
            {teams.data.teams.map((t) => (
              <LinkRow key={t.id} to={href('teams', t.id)} cells={[t.name, t.members, t.projects, t.admins.join(', ') || '–']} />
            ))}
          </Table>
        )}
      </div>
      {adding && (
        <NameDialog
          title="New team"
          ok="Create team"
          submit={async (name) => {
            await call('teams.create', { name });
            say(`${name} is a team.`);
            teams.reload();
          }}
          onClose={() => setAdding(false)}
        />
      )}
    </>
  );
}

export function TeamInvites({ team, invites, projects, reload }: { team: Team; invites: Invite[]; projects: Project[]; reload(): void }) {
  const { act, say } = useAdmin();
  const revoke = async (i: Invite) => {
    if (!(await askConfirm('Stop this invite link working?', { ok: 'Revoke', danger: true }))) return;
    await act(async () => {
      await call('teams.revokeInvite', { team: team.id, id: i.id });
      say('Revoked.');
      reload();
    });
  };
  return <Invites list={invites} projects={projects} revoke={(i) => void revoke(i)} />;
}

export function TeamInvite({ team, projects, reload, onClose }: { team: Team; projects: Project[]; reload(): void; onClose(): void }) {
  const { showLink } = useAdmin();
  return (
    <InviteDialog
      title={`Invite link to ${team.name}`}
      projects={projects}
      submit={async (a) => {
        const made = await call<InviteMade>('teams.invite', { team: team.id, ...a });
        const project = projects.find((p) => p.id === a.project);
        showLink({
          title: `Invite link to ${team.name}`,
          made: { link: made.link, password: made.password, expiresAt: made.invite.expiresAt },
          what: `Whoever has both joins ${team.name}${project ? ` and ${project.name} as ${made.invite.role}` : ''} (${plural(made.invite.usesLeft, 'use')}).`,
        });
        reload();
      }}
      onClose={onClose}
    />
  );
}

type TeamData = { team: Team; members: Member[]; projects: Project[]; invites: Invite[]; people: Person[] };

export function TeamPage({ id }: { id: string }) {
  const { act, say } = useAdmin();
  const [dialog, setDialog] = useState<'rename' | 'remove' | 'add' | 'invite' | 'logo'>();
  const d = useLoad<TeamData>(async () => {
    const [m, p, i, people] = await Promise.all([
      call<{ members: Member[]; team: Team }>('teams.members', { team: id }),
      call<{ projects: Project[] }>('teams.projects', { team: id }),
      call<{ invites: Invite[] }>('teams.invites', { team: id }),
      call<{ people: Person[] }>('people.list'),
    ]);
    return { team: m.team, members: m.members, projects: p.projects, invites: i.invites, people: people.people };
  }, id);
  if (!d.data) return <Missing section="teams" label="Teams" error={d.error} />;
  const { team, members, projects, invites, people } = d.data;
  const setAdmin = (m: Member, admin: boolean) =>
    act(async () => {
      await call('teams.setAdmin', { team: id, person: m.id, admin });
      say(`${m.name} is ${admin ? 'an admin' : 'a member'} of ${team.name}.`);
      d.reload();
    });
  const removePerson = async (m: Member) => {
    if (!(await askConfirm(`Take ${m.name} out of ${team.name} and its projects?`, { ok: 'Take out', danger: true }))) return;
    await act(async () => {
      await call('teams.removePerson', { team: id, person: m.id });
      say(`${m.name} is out of ${team.name}.`);
      d.reload();
    });
  };
  return (
    <>
      <PageHead title={team.name} crumb={{ label: 'Teams', to: href('teams') }}>
        {remote && <button className="btn" onClick={() => setDialog('logo')}>Workspace logo</button>}
        <button className="btn" onClick={() => setDialog('rename')}>
          Rename
        </button>
        <button className="btn danger" onClick={() => setDialog('remove')}>
          <Trash2 size={14} />
          Remove team
        </button>
      </PageHead>
      <div className="page-body">
        <Block
          title="People"
          actions={
            <button className="btn small" onClick={() => setDialog('add')}>
              <UserPlus size={13} />
              Add someone
            </button>
          }
        >
          {members.length === 0 ? (
            <Empty>No one is in {team.name} yet.</Empty>
          ) : (
            <Table head={['Name', 'Role', '']}>
              {members.map((m) => (
                <tr key={m.id}>
                  <td>
                    <a href={href('people', m.id)}>{m.name}</a>
                  </td>
                  <td>{m.role === 'admin' ? <span className="badge is-accent">Team admin</span> : 'Member'}</td>
                  <td className="row-buttons">
                    <button className="btn small" onClick={() => void setAdmin(m, m.role !== 'admin')}>
                      {m.role === 'admin' ? 'Make member' : 'Make team admin'}
                    </button>
                    <button className="btn small" onClick={() => void removePerson(m)}>
                      Take out
                    </button>
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Block>
        <Block title="Projects">
          {projects.length === 0 ? (
            <Empty>No projects yet: people make them in Lanka and share them with the team.</Empty>
          ) : (
            <Table head={['Name', 'Members', 'Owners']}>
              {projects.map((p) => (
                <LinkRow key={p.id} to={href('projects', p.id)} cells={[p.name, p.members, p.owners.join(', ') || '–']} />
              ))}
            </Table>
          )}
        </Block>
        <Block
          title="Invite links"
          actions={
            <button className="btn small" onClick={() => setDialog('invite')}>
              <Link2 size={13} />
              Make an invite link
            </button>
          }
        >
          <TeamInvites team={team} invites={invites} projects={projects} reload={d.reload} />
        </Block>
      </div>
      {dialog === 'rename' && (
        <NameDialog
          title="Rename the team"
          ok="Rename"
          start={team.name}
          submit={async (name) => {
            await call('teams.rename', { team: id, name });
            say(`${team.name} is ${name} now.`);
            d.reload();
          }}
          onClose={() => setDialog(undefined)}
        />
      )}
      {dialog === 'logo' && <TeamLogo team={team} onClose={() => setDialog(undefined)} />}
      {dialog === 'remove' && <RemoveTeam team={team} files={projects.length} onClose={() => setDialog(undefined)} />}
      {dialog === 'add' && <AddToTeam team={team} people={people.filter((p) => !members.some((m) => m.id === p.id))} onClose={() => setDialog(undefined)} done={d.reload} />}
      {dialog === 'invite' && <TeamInvite team={team} projects={projects} reload={d.reload} onClose={() => setDialog(undefined)} />}
    </>
  );
}

function RemoveTeam({ team, files, onClose }: { team: Team; files: number; onClose(): void }) {
  const { say } = useAdmin();
  const [typed, setTyped] = useState('');
  return (
    <FormDialog
      title={`Remove ${team.name}`}
      ok="Remove for good"
      kind="delete"
      danger
      disabled={typed.trim().toLowerCase() !== team.name.toLowerCase()}
      submit={async () => {
        const r = await call<{ files: number }>('teams.remove', { team: team.id, confirm: typed.trim() });
        say(`${team.name} is gone (${plural(r.files, 'file')} removed). Backups still hold it.`);
        go('teams');
      }}
      onClose={onClose}
    >
      <p>
        This removes {team.name} with its {plural(files, 'project')} (their docs and files), invites and memberships, for good. Backups keep them.
      </p>
      <Field label={`Type ${team.name} to remove it`}>
        <input value={typed} onChange={(e) => setTyped(e.target.value)} data-autofocus autoComplete="off" />
      </Field>
    </FormDialog>
  );
}

function AddToTeam({ team, people, onClose, done }: { team: Team; people: Person[]; onClose(): void; done(): void }) {
  const { say, showLink } = useAdmin();
  const [fresh, setFresh] = useState(true);
  const [name, setName] = useState('');
  const [person, setPerson] = useState(people[0]?.id ?? '');
  const [admin, setAdmin] = useState(false);
  return (
    <FormDialog
      title={`Add someone to ${team.name}`}
      ok={fresh ? 'Make their account' : 'Add'}
      kind="create"
      disabled={fresh ? !name.trim() : !person}
      submit={async () => {
        if (fresh) {
          const made = await call<LinkMade>('people.add', { name: name.trim(), team: team.id, teamAdmin: admin });
          showLink({ title: `Setup link for ${name.trim()}`, made, what: `Open the link in Lanka on ${name.trim()}’s computer and type the password: it gets its account, its own key, and ${team.name}.` });
        } else {
          await call('teams.add', { team: team.id, person, admin });
          say(`${people.find((p) => p.id === person)?.name} is in ${team.name}.`);
        }
        done();
      }}
      onClose={onClose}
    >
      <div className="segmented" role="group" aria-label="Who">
        <button type="button" className={fresh ? 'is-on' : ''} aria-pressed={fresh} onClick={() => setFresh(true)}>
          A new account
        </button>
        <button type="button" className={fresh ? '' : 'is-on'} aria-pressed={!fresh} onClick={() => setFresh(false)} disabled={people.length === 0}>
          Someone with an account
        </button>
      </div>
      {fresh ? (
        <Field label="Their name" hint="You get a setup link and its password for their computer.">
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} data-autofocus />
        </Field>
      ) : (
        <Field label="Who">
          <select value={person} onChange={(e) => setPerson(e.target.value)} data-autofocus>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <label className="check">
        <input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} />
        Team admin: manages {team.name}’s people, projects and invites
      </label>
    </FormDialog>
  );
}

// --- People ---

export function People() {
  const { showLink } = useAdmin();
  const people = useLoad(() => Promise.all([call<{ people: Person[] }>('people.list'), call<{ teams: Team[] }>('teams.list')]));
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHead title="People">
        <button className="btn primary" onClick={() => setAdding(true)}>
          <UserPlus size={14} />
          Add person
        </button>
      </PageHead>
      <div className="page-body">
        <p className="lead muted">Everyone with an account on this host. Each registered computer signs in with its own key.</p>
        {!people.data ? (
          <Loading error={people.error} />
        ) : people.data[0].people.length === 0 ? (
          <Empty>No accounts yet.</Empty>
        ) : (
          <Table head={['Name', 'Role', 'Teams', 'Computers', 'Projects']}>
            {people.data[0].people.map((p) => (
              <LinkRow key={p.id} to={href('people', p.id)} cells={[p.name, <PersonRole key="r" p={p} />, p.teams.join(', ') || '–', p.devices, p.projects]} />
            ))}
          </Table>
        )}
      </div>
      {adding && people.data && (
        <AddPerson
          teams={people.data[1].teams}
          onClose={() => setAdding(false)}
          done={(name, made, team) => {
            showLink({ title: `Setup link for ${name}`, made, what: `Open the link in Lanka on ${name}’s computer and type the password: it gets its account and its own key${team ? `, and ${team}` : ''}.` });
            people.reload();
          }}
        />
      )}
    </>
  );
}

function PersonRole({ p }: { p: Person }) {
  return (
    <span className="role">
      {p.role === 'admin' ? <span className="badge is-accent">Host admin</span> : 'User'}
      {p.suspended && <span className="badge is-danger">Suspended</span>}
    </span>
  );
}

function AddPerson({ teams, onClose, done }: { teams: Team[]; onClose(): void; done(name: string, made: LinkMade, team?: string): void }) {
  const [name, setName] = useState('');
  const [team, setTeam] = useState(teams[0]?.id ?? '');
  const [admin, setAdmin] = useState(false);
  return (
    <FormDialog
      title="Add person"
      ok="Make their account"
      kind="create"
      disabled={!name.trim()}
      submit={async () => {
        const made = await call<LinkMade>('people.add', { name: name.trim(), team: team || undefined, admin });
        done(name.trim(), made, teams.find((t) => t.id === team)?.name);
      }}
      onClose={onClose}
    >
      <Field label="Their name" hint="You get a setup link and its password for their computer.">
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} data-autofocus />
      </Field>
      <Field label="Team">
        <select value={team} onChange={(e) => setTeam(e.target.value)}>
          <option value="">No team yet</option>
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </Field>
      <label className="check">
        <input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} />
        Make host admin. Dashboard sign-in still requires a server operator link.
      </label>
    </FormDialog>
  );
}

export function PersonPage({ id, passwords }: { id: string; passwords: boolean }) {
  const { act, say, showLink } = useAdmin();
  const [resetting, setResetting] = useState(false);
  const d = useLoad(async () => {
    const [list, devices] = await Promise.all([call<{ people: Person[] }>('people.list'), call<{ devices: Device[] }>('people.devices', { person: id })]);
    const person = list.people.find((p) => p.id === id);
    if (!person) throw new Error('No one here has this account.');
    return { person, devices: devices.devices };
  }, id);
  if (!d.data) return <Missing section="people" label="People" error={d.error} />;
  const { person: p, devices } = d.data;
  const change = (op: string, said: string, args: Record<string, unknown> = {}) =>
    act(async () => {
      await call(op, { person: id, ...args });
      say(said);
      d.reload();
    });
  const reset = async () => {
    const question = `Verify ${p.name}’s identity independently before sharing a reset link for ${p.contactEmail}. Once they use it, all existing devices will be revoked. Create a reset link?`;
    if (!(await askConfirm(question, { ok: 'Create reset link', danger: true }))) return;
    setResetting(true);
    await act(async () => {
      const made = await call<LinkMade>('people.resetPassword', { user: id });
      showLink({
        title: `Password reset for ${p.name}`,
        made,
        code: true,
        what: 'Send the link and code separately to the verified account holder. Using the link and code to set a new password revokes all existing devices.',
      });
    });
    setResetting(false);
  };
  const recover = async () => {
    if (!(await askConfirm(`Verify ${p.name}’s identity first. Anyone with this link and password can add a computer to their account. Existing devices stay signed in.`, { ok: 'Create recovery link' }))) return;
    await act(async () => {
      const made = await call<LinkMade>('people.recover', { person: id });
      showLink({ title: `Recovery link for ${p.name}`, made, what: `Open the link in Lanka on ${p.name}’s new computer and type the password: it signs in to their account with a key of its own.` });
    });
  };
  const remove = async () => {
    if (!(await askConfirm(`Remove ${p.name}’s account, its computers and memberships? This can’t be undone.`, { ok: 'Remove', danger: true }))) return;
    if (await change('people.remove', `${p.name} is removed.`)) go('people');
  };
  const suspend = async () => {
    if (!(await askConfirm(`Suspend ${p.name}? They can’t sign in, and their sessions end now.`, { ok: 'Suspend', danger: true }))) return;
    await change('people.suspend', `${p.name} is suspended.`);
  };
  const revoke = async (dev: Device) => {
    if (!(await askConfirm(`Stop ${dev.name} signing in to ${p.name}’s account? Its sessions end now.`, { ok: 'Revoke', danger: true }))) return;
    await change('people.revokeDevice', `${dev.name} can’t sign in to ${p.name}’s account any more.`, { device: dev.id });
  };
  return (
    <>
      <PageHead title={p.name} crumb={{ label: 'People', to: href('people') }}>
        {passwords && p.contactEmail && (
          <button className="btn" disabled={resetting || p.suspended} onClick={() => void reset()}>Reset password</button>
        )}
        <button className="btn" onClick={() => void recover()}>
          <Link2 size={14} />
          Recovery link
        </button>
        {p.suspended ? (
          <button className="btn" onClick={() => void change('people.unsuspend', `${p.name} can sign in again.`)}>
            Unsuspend
          </button>
        ) : (
          <button className="btn" onClick={() => void suspend()}>
            Suspend
          </button>
        )}
        <button className="btn danger" onClick={() => void remove()} {...intent('delete')}>
          <Trash2 size={14} />
          Remove
        </button>
      </PageHead>
      <div className="page-body">
        <dl className="facts">
          <dt>Role</dt>
          <dd>
            <PersonRole p={p} />
            <button className="btn small" onClick={() => void change('people.setAdmin', `${p.name} is ${p.role === 'admin' ? 'a user' : 'a host admin'}.`, { admin: p.role !== 'admin' })}>
              {p.role === 'admin' ? 'Make user' : 'Make host admin'}
            </button>
          </dd>
          {p.contactEmail && (
            <>
              <dt>Contact email</dt>
              <dd>{p.contactEmail} <span className="muted">Unverified</span></dd>
            </>
          )}
          <dt>Teams</dt>
          <dd>{p.teams.join(', ') || 'None'}</dd>
          <dt>Projects</dt>
          <dd>{p.projects}</dd>
          <dt>Account made</dt>
          <dd>{when(p.createdAt)}</dd>
        </dl>
        <Block title="Computers">
          {devices.length === 0 ? (
            <Empty>No computer signs in to this account yet: make a recovery link to add one.</Empty>
          ) : (
            <Table head={['Name', 'Added', 'Last signed in', '']}>
              {devices.map((dev) => (
                <tr key={dev.id}>
                  <td>{dev.name}</td>
                  <td>{when(dev.createdAt)}</td>
                  <td>{dev.usedAt ? when(dev.usedAt) : 'Never'}</td>
                  <td className="row-buttons">
                    <button className="btn small" onClick={() => void revoke(dev)}>
                      Revoke
                    </button>
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Block>
      </div>
    </>
  );
}

// --- Projects ---

export function Projects() {
  const { act, say } = useAdmin();
  const [deleted, setDeleted] = useState(false);
  const list = useLoad(() => call<{ projects: Project[] }>('projects.list', { deleted }), String(deleted));
  const restoreOne = (p: Project) =>
    act(async () => {
      await call('projects.restore', { project: p.id });
      say(`${p.name} is back.`);
      list.reload();
    });
  const purge = async (p: Project) => {
    if (!(await askConfirm(`Remove ${p.name} for good: its docs, files, members and invites? Backups still hold it.`, { ok: 'Remove for good', danger: true }))) return;
    await act(async () => {
      const r = await call<{ files: number }>('projects.purge', { project: p.id });
      say(`${p.name} is gone for good (${plural(r.files, 'file')} removed).`);
      list.reload();
    });
  };
  return (
    <>
      <PageHead title="Projects">
        <div className="segmented" role="group" aria-label="Which projects">
          <button className={deleted ? '' : 'is-on'} aria-pressed={!deleted} onClick={() => setDeleted(false)}>
            Shared
          </button>
          <button className={deleted ? 'is-on' : ''} aria-pressed={deleted} onClick={() => setDeleted(true)}>
            Deleted
          </button>
        </div>
      </PageHead>
      <div className="page-body">
        <p className="lead muted">{deleted ? 'Deleted projects are hidden from everyone until you restore them.' : 'The projects people share with their teams through this host.'}</p>
        {!list.data ? (
          <Loading error={list.error} />
        ) : list.data.projects.length === 0 ? (
          <Empty>{deleted ? 'No deleted projects.' : 'No projects yet: people share them from Lanka.'}</Empty>
        ) : deleted ? (
          <Table head={['Name', 'Team', 'Deleted', '']}>
            {list.data.projects.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td>{p.team?.name ?? '–'}</td>
                <td>{when(p.deletedAt)}</td>
                <td className="row-buttons">
                  <button className="btn small" onClick={() => void restoreOne(p)}>
                    <RotateCcw size={13} />
                    Restore
                  </button>
                  <button className="btn small danger" onClick={() => void purge(p)} {...intent('delete')}>
                    Remove for good
                  </button>
                </td>
              </tr>
            ))}
          </Table>
        ) : (
          <Table head={['Name', 'Team', 'Members', 'Owners']}>
            {list.data.projects.map((p) => (
              <LinkRow key={p.id} to={href('projects', p.id)} cells={[p.name, p.team?.name ?? '–', p.members, p.owners.join(', ') || '–']} />
            ))}
          </Table>
        )}
      </div>
    </>
  );
}

type ProjectData = { project: Project; members: Member[]; invites: Invite[]; people: Person[] };

export function ProjectPage({ id }: { id: string }) {
  const { act, say, showLink } = useAdmin();
  const [dialog, setDialog] = useState<'add' | 'invite'>();
  const d = useLoad<ProjectData>(async () => {
    const [m, i, people] = await Promise.all([
      call<{ project: Project; members: Member[] }>('projects.members', { project: id }),
      call<{ invites: Invite[] }>('invites.list', { project: id }),
      call<{ people: Person[] }>('people.list'),
    ]);
    return { project: m.project, members: m.members, invites: i.invites, people: people.people };
  }, id);
  if (!d.data) return <Missing section="projects" label="Projects" error={d.error} />;
  const { project, members, invites, people } = d.data;
  const setRole = (m: Member, role: string) =>
    act(async () => {
      await call('projects.setRole', { project: id, person: m.id, role });
      say(`${m.name} is ${role} of ${project.name}.`);
      d.reload();
    });
  const removeMember = async (m: Member) => {
    if (!(await askConfirm(`Take ${m.name} off ${project.name}?`, { ok: 'Take off', danger: true }))) return;
    await act(async () => {
      await call('projects.removeMember', { project: id, person: m.id });
      say(`${m.name} is off ${project.name}.`);
      d.reload();
    });
  };
  const remove = async () => {
    if (!(await askConfirm(`Delete ${project.name}? It’s hidden from everyone; Projects → Deleted brings it back.`, { ok: 'Delete', danger: true }))) return;
    await act(async () => {
      await call('projects.delete', { project: id });
      say(`${project.name} is deleted.`);
      go('projects');
    });
  };
  const revoke = async (i: Invite) => {
    if (!(await askConfirm('Stop this invite link working?', { ok: 'Revoke', danger: true }))) return;
    await act(async () => {
      await call('invites.revoke', { project: id, id: i.id });
      say('Revoked.');
      d.reload();
    });
  };
  return (
    <>
      <PageHead title={project.name} crumb={{ label: 'Projects', to: href('projects') }}>
        <button className="btn danger" onClick={() => void remove()} {...intent('delete')}>
          <Trash2 size={14} />
          Delete project
        </button>
      </PageHead>
      <div className="page-body">
        <dl className="facts">
          <dt>Team</dt>
          <dd>{project.team ? <a href={href('teams', project.team.id)}>{project.team.name}</a> : '–'}</dd>
          <dt>Shared</dt>
          <dd>{when(project.createdAt)}</dd>
        </dl>
        <Block
          title="Members"
          actions={
            <button className="btn small" onClick={() => setDialog('add')}>
              <UserPlus size={13} />
              Add someone
            </button>
          }
        >
          {members.length === 0 ? (
            <Empty>No members.</Empty>
          ) : (
            <Table head={['Name', 'Role', '']}>
              {members.map((m) => (
                <tr key={m.id}>
                  <td>
                    <a href={href('people', m.id)}>{m.name}</a>
                  </td>
                  <td>
                    <select className="small" value={m.role} aria-label={`${m.name}’s role`} onChange={(e) => void setRole(m, e.target.value)}>
                      <option value="owner">Owner</option>
                      <option value="editor">Editor</option>
                      <option value="viewer">Viewer</option>
                    </select>
                  </td>
                  <td className="row-buttons">
                    <button className="btn small" onClick={() => void removeMember(m)}>
                      Take off
                    </button>
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Block>
        <Block
          title="Invite links"
          actions={
            <button className="btn small" onClick={() => setDialog('invite')}>
              <Link2 size={13} />
              Make an invite link
            </button>
          }
        >
          <Invites list={invites} projects={[project]} revoke={(i) => void revoke(i)} />
        </Block>
      </div>
      {dialog === 'add' && <AddMember project={project} people={people.filter((p) => !members.some((m) => m.id === p.id))} onClose={() => setDialog(undefined)} done={d.reload} />}
      {dialog === 'invite' && (
        <InviteDialog
          title={`Invite link to ${project.name}`}
          submit={async (a) => {
            const made = await call<InviteMade>('invites.create', { project: id, role: a.role, days: a.days, uses: a.uses });
            showLink({
              title: `Invite link to ${project.name}`,
              made: { link: made.link, password: made.password, expiresAt: made.invite.expiresAt },
              what: `Whoever has both joins ${project.name} as ${made.invite.role} (${plural(made.invite.usesLeft, 'use')}).`,
            });
            d.reload();
          }}
          onClose={() => setDialog(undefined)}
        />
      )}
    </>
  );
}

function AddMember({ project, people, onClose, done }: { project: Project; people: Person[]; onClose(): void; done(): void }) {
  const { say } = useAdmin();
  const [person, setPerson] = useState(people[0]?.id ?? '');
  const [role, setRole] = useState('editor');
  return (
    <FormDialog
      title={`Add someone to ${project.name}`}
      ok="Add"
      kind="create"
      disabled={!person}
      submit={async () => {
        await call('projects.setRole', { project: project.id, person, role });
        say(`${people.find((p) => p.id === person)?.name} is ${role} of ${project.name}.`);
        done();
      }}
      onClose={onClose}
    >
      {people.length === 0 ? (
        <p className="muted">Everyone with an account is a member already. Add people under People.</p>
      ) : (
        <>
          <Field label="Who" hint={project.team ? `They join ${project.team.name} too.` : undefined}>
            <select value={person} onChange={(e) => setPerson(e.target.value)} data-autofocus>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Role">
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="owner">Owner</option>
              <option value="editor">Editor</option>
              <option value="viewer">Viewer (reads only)</option>
            </select>
          </Field>
        </>
      )}
    </FormDialog>
  );
}

// --- Backups and health ---

export function Backups() {
  const { act, say, status, refresh } = useAdmin();
  const [busy, setBusy] = useState(false);
  const d = useLoad(() => Promise.all([call<{ backups: Backup[]; last: LastBackup | null }>('backups.list'), context()]));
  const run = async () => {
    setBusy(true);
    await act(async () => {
      const made = await call<Backup>('backups.run');
      say(`Backed up to ${made.name} (${made.docs} docs, ${made.blobs} files, ${bytes(made.bytes)}).`);
      d.reload();
    });
    setBusy(false);
  };
  const back = async (b: Backup) => {
    if (!(await askConfirm(`Restore ${b.name} from ${when(b.createdAt)}? The current data is set aside in the data folder, not deleted.`, { ok: 'Restore' }))) return;
    await act(async () => {
      const r = await restore(b.name);
      say(`Restored ${r.name}. The data it replaced is in ${r.aside}. Start the host again.`);
      refresh();
      d.reload();
    });
  };
  const last = d.data?.[0].last;
  return (
    <>
      <PageHead title="Backups">
        <button className="btn primary" onClick={() => void run()} disabled={busy} {...intent('create')}>
          <Archive size={14} />
          {busy ? 'Backing up…' : 'Back up now'}
        </button>
      </PageHead>
      <div className="page-body">
        {remote && <p className="lead muted">Backups are verified when created. To restore one, stop the host and use the local admin tools.</p>}
        {!remote && d.data && <p className="lead muted">The host backs up every night, to {d.data[1].backups}. Each backup is checked as it is made.</p>}
        {last && !last.ok && <p className="form-error">The last backup failed {when(last.at)}: {last.error}</p>}
        {!remote && status.running && <p className="warn-note">Restoring needs the host stopped: stop it (Ctrl-C where it runs, or stop its service), then restore here and start it again.</p>}
        {!d.data ? (
          <Loading error={d.error} />
        ) : d.data[0].backups.length === 0 ? (
          <Empty>No backups yet.</Empty>
        ) : (
          <Table head={['Backup', 'Made', 'Docs', 'Files', 'Size', ...(remote ? [] : [''])]}>
            {d.data[0].backups.map((b) => (
              <tr key={b.name}>
                <td className="mono">{b.name}</td>
                <td>{when(b.createdAt)}</td>
                <td>{b.docs}</td>
                <td>{b.blobs}</td>
                <td>{bytes(b.bytes)}</td>
                {!remote && (
                  <td className="row-buttons">
                    <button className="btn small" disabled={status.running} title={status.running ? 'Stop the host first' : undefined} onClick={() => void back(b)}>
                      Restore
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </Table>
        )}
      </div>
    </>
  );
}

export function Health() {
  const h = useLoad(() => call<HealthReport>('health'));
  const r = h.data;
  const stat = (label: string, value: ReactNode) => (
    <div className="stat" key={label}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  const last = r?.lastBackup;
  return (
    <>
      <PageHead title="Health">
        <button className="btn" onClick={h.reload}>
          <RefreshCw size={14} />
          Refresh
        </button>
      </PageHead>
      <div className="page-body">
        {!r ? (
          <Loading error={h.error} />
        ) : (
          <dl className="stats">
            {stat('Host', r.running ? 'Running' : 'Stopped')}
            {stat('Up for', r.running ? duration(r.uptimeSeconds) : '–')}
            {stat('Connections', r.connections)}
            {stat('Docs', `${r.docsLoaded} loaded, ${r.docsStored} stored`)}
            {stat('Projects', r.projects)}
            {stat('Accounts', r.accounts)}
            {stat('Files', `${r.blobs.count} (${bytes(r.blobs.bytes)})`)}
            {stat('Disk', `${bytes(r.disk.free)} free of ${bytes(r.disk.total)}`)}
            {stat('Last backup', !last ? 'None yet' : last.ok ? `${when(last.at)}${last.warning ? ` (${last.warning})` : ''}` : <span className="danger-text">Failed {when(last.at)}: {last.error}</span>)}
          </dl>
        )}
        <Updates />
      </div>
    </>
  );
}

function Missing({ section, label, error }: { section: SectionName; label: string; error?: string }) {
  return (
    <>
      <PageHead title={error ? 'Not found' : 'Loading…'} crumb={{ label, to: href(section) }} />
      <div className="page-body">{error ? <p className="form-error">{error}</p> : <Loading />}</div>
    </>
  );
}
