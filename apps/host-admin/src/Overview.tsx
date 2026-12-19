// The hosted admin page opens on the server's health and the selected team's invitations.

import { useState } from 'react';
import { Activity, Archive, ArrowUpRight, FolderKanban, HardDrive, RefreshCw, Server, UserPlus, UserRound, Users } from 'lucide-react';
import { call, type Health, type Invite, type Project, type Team } from './api.ts';
import { PersonalInvitation, type Inbox } from './Access.tsx';
import { TeamInvite, TeamInvites } from './sections.tsx';
import { Block, Empty, Loading, PageHead, bytes, duration, href, useAdmin, useLoad, when } from './ui.tsx';

export function Overview({ inbox }: { inbox: Inbox }) {
  const [selected, select] = useState('');
  const [turn, setTurn] = useState(0);
  const { data, error } = useLoad(async () => {
    const [health, { teams }] = await Promise.all([call<Health>('health'), call<{ teams: Team[] }>('teams.list')]);
    return { health, teams };
  }, String(turn));
  const team = data?.teams.find((t) => t.id === selected) ?? data?.teams[0];
  return (
    <>
      <PageHead title="Overview">
        <button className="btn" onClick={() => { setTurn((n) => n + 1); inbox.reload(); }}>
          <RefreshCw size={14} /> Refresh
        </button>
      </PageHead>
      <div className="page-body overview">
        {!data ? <Loading error={error} /> : (
          <>
            <Summary health={data.health} teams={data.teams.length} />
            {team ? (
              <Invitations inbox={inbox} key={team.id} team={team} teams={data.teams} select={select} />
            ) : (
              <Empty><a href={href('teams')}>Create a team</a> to invite people.</Empty>
            )}
            <Storage health={data.health} />
          </>
        )}
      </div>
    </>
  );
}

function Summary({ health, teams }: { health: Health; teams: number }) {
  const { status } = useAdmin();
  const stats = [
    { label: 'People', count: health.accounts, section: 'people', icon: UserRound },
    { label: 'Teams', count: teams, section: 'teams', icon: Users },
    { label: 'Projects', count: health.projects, section: 'projects', icon: FolderKanban },
    { label: 'Connections', count: health.connections, section: 'health', icon: Activity },
  ] as const;
  return (
    <section className="host-summary" aria-label="Host">
      <div className="host-heading">
        <Server size={20} />
        <h2>{status.url.replace(/^https?:\/\//, '')}</h2>
        <span className="host-uptime">
          <span className={health.running ? 'dot is-on' : 'dot'} />
          {health.running ? `Running · ${health.uptimeSeconds < 60 ? 'Just started' : duration(health.uptimeSeconds)}` : 'Stopped'}
        </span>
      </div>
      <div className="host-counts">
        {stats.map(({ label, count, section, icon: Icon }) => (
          <a key={label} href={href(section)}>
            <Icon size={16} /> {label}
            <strong>{count}</strong>
          </a>
        ))}
      </div>
    </section>
  );
}

function Invitations({ team, teams, select, inbox }: { inbox: Inbox; team: Team; teams: Team[]; select(id: string): void }) {
  const [dialog, setDialog] = useState<'shared' | 'person'>();
  const { data, error, reload } = useLoad(async () => {
    const [{ invites }, { projects }] = await Promise.all([
      call<{ invites: Invite[] }>('teams.invites', { team: team.id }),
      call<{ projects: Project[] }>('teams.projects', { team: team.id }),
    ]);
    return { invites, projects };
  });
  return (
    <Block title="Invitations" actions={
      <div className="invite-actions">
        <select aria-label="Team" value={team.id} onChange={(e) => select(e.target.value)}>
          {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <button className="btn large" onClick={() => setDialog('shared')} disabled={!data}>Shared link</button>
        <button className="btn primary large" onClick={() => setDialog('person')}>
          <UserPlus size={16} /> Invite person
        </button>
      </div>
    }>
      {inbox.error && <Loading error={inbox.error} />}
      {inbox.data && (
        <a className="access-summary" href={href('requests')}>
          Access requests ({inbox.data.requests.length}) · Personal invitations ({inbox.data.invitations.length}) →
        </a>
      )}
      <strong>Shared links for {team.name}</strong>
      {(!data || error) && <Loading error={error} />}
      {data && <TeamInvites team={team} {...data} reload={reload} />}
      {data && dialog === 'shared' && <TeamInvite team={team} projects={data.projects} reload={reload} onClose={() => setDialog(undefined)} />}
      {dialog === 'person' && <PersonalInvitation initialTeam={team.id} canEmail={inbox.canEmail} teams={teams} reload={inbox.reload} onClose={() => setDialog(undefined)} />}
    </Block>
  );
}

function Storage({ health: { disk, lastBackup } }: { health: Health }) {
  return (
    <div className="host-storage">
      <a href={href('health')}>
        <h2><HardDrive size={16} /> Server disk <ArrowUpRight size={14} /></h2>
        {disk.total ? (
          <>
            <span>{bytes(disk.free)} free of {bytes(disk.total)}</span>
            <meter aria-label="Disk used" min={0} max={disk.total} value={disk.total - disk.free} />
          </>
        ) : <span>Disk space unavailable</span>}
      </a>
      <a href={href('backups')}>
        <h2><Archive size={16} /> Last backup <ArrowUpRight size={14} /></h2>
        {!lastBackup ? <span>No backups yet</span> : lastBackup.ok ? (
          <>
            <span>{when(lastBackup.at)}</span>
            {lastBackup.warning && <span className="warn-note">{lastBackup.warning}</span>}
          </>
        ) : <span className="danger-text">Failed {when(lastBackup.at)}. {lastBackup.error}</span>}
      </a>
    </div>
  );
}
