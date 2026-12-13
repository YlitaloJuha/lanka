// A project's host (the desktop app): a local project's Publish to a host, a hosted one's members and invite links. Invite
// exists only on hosted projects; the host keeps members and links, the engine asks it as your account there.

import { useCallback, useEffect, useState } from 'react';
import { Link2, Trash2, Upload } from 'lucide-react';
import type { HostAccountInfo, HostInvite, HostInviteMade, HostMember } from '@lanka/core';
import { api } from '../api.ts';
import { announce } from '../ui/announce.ts';
import { askConfirm } from '../ui/confirm.tsx';
import { CopyButton } from '../ui/CopyButton.tsx';
import { formatDate, formatFullDateTime, relativeTime } from '../ui/dates.ts';
import { Detail, DetailCard } from '../ui/Detail.tsx';
import { PersonAvatar } from '../ui/PersonAvatar.tsx';
import { Modal } from '../ui/Modal.tsx';
import { useProjects } from '../data/library.ts';
import { hostName, useHostSync } from './host-sync.ts';

const ROLE_NAME = { owner: 'Owner', editor: 'Can edit', viewer: 'Can view' } as const;
const ROLE_WORDS = {
  owner: 'Manages the project on its host: members, invites, settings',
  editor: 'Changes canvases and tasks',
  viewer: 'Reads the canvases; changes nothing',
} as const;

/** Publish a local project to a host you're signed in to. */
function Publish({ projectId, name }: { projectId: string; name: string }) {
  const [accounts, setAccounts] = useState<HostAccountInfo[]>();
  const [host, setHost] = useState('');
  const [team, setTeam] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    void api.accounts().then((r) => {
      const on = r.accounts.filter((a) => a.state === 'signed-in');
      setAccounts(on);
      setHost(on[0]?.host ?? '');
    }, () => setAccounts([]));
  }, []);
  if (!accounts) return null;
  // The teams of the account on the chosen host: the project goes in one of them
  const teams = accounts.find((a) => a.host === host)?.teams ?? [];
  const inTeam = teams.find((t) => t.id === team) ?? (teams.length === 1 ? teams[0] : undefined);
  const publish = async () => {
    const where = inTeam ? `${inTeam.name} on ${hostName(host)}` : hostName(host);
    if (!(await askConfirm(`Publish ${name} to ${where}? Its canvases and comments go to the host, and the people you invite there can open them.`, { ok: 'Publish' }))) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.publishProject(projectId, host, inTeam?.id);
      announce(`${name} is on ${hostName(host)}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack">
      <p className="pd-hint">This project is on this computer only. Publish it to a host to invite people to it.</p>
      {accounts.length === 0 ? (
        <p className="pd-hint">Sign in to a host first: Lanka menu → Settings… → Accounts.</p>
      ) : (
        <div className="pd-buttons">
          {accounts.length > 1 && (
            <select value={host} onChange={(e) => (setHost(e.target.value), setTeam(''))} aria-label="Host">
              {accounts.map((a) => (
                <option key={a.id} value={a.host}>
                  {hostName(a.host)}
                </option>
              ))}
            </select>
          )}
          {teams.length > 1 && (
            <select value={team} onChange={(e) => setTeam(e.target.value)} aria-label="Team">
              <option value="">Choose a team…</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
          <button data-intent="send" type="button" className="btn" disabled={busy || !host || (teams.length > 1 && !inTeam)} onClick={() => void publish()}>
            <Upload size={14} /> {busy ? 'Publishing…' : `Publish to ${host ? hostName(host) : 'a host'}…`}
          </button>
        </div>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** A hosted project's members and invite links, from its host. */
function Members({ projectId }: { projectId: string }) {
  const [members, setMembers] = useState<HostMember[]>();
  const [invites, setInvites] = useState<HostInvite[]>([]);
  const [made, setMade] = useState<HostInviteMade>();
  const [role, setRole] = useState<'editor' | 'viewer'>('editor');
  const [error, setError] = useState<string>();
  const load = useCallback(async () => {
    try {
      setMembers((await api.hostMembers(projectId)).members);
      setInvites(await api.hostInvites(projectId).then((r) => r.invites, () => []));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [projectId]);
  useEffect(() => void load(), [load]);

  const make = async () => {
    setError(undefined);
    try {
      setMade(await api.makeHostInvite(projectId, { role }));
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const revoke = async (id: string) => {
    setError(undefined);
    try {
      await api.revokeHostInvite(projectId, id);
      if (made?.invite.id === id) setMade(undefined);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="stack">
      {members && (
        <ul className="pd-members" aria-label="Members">
          {members.map((m) => (
            <li key={m.id} className="pd-member">
              <PersonAvatar id={m.id} name={m.name} size={24} role={ROLE_NAME[m.role]} />
              <span className="pd-member-who">
                <span>{m.name}</span>
              </span>
              <Detail tabbable className="muted small" tip={<DetailCard title={ROLE_NAME[m.role]} sub={ROLE_WORDS[m.role]} />}>
                {ROLE_NAME[m.role]}
              </Detail>
            </li>
          ))}
        </ul>
      )}
      <div className="pd-buttons">
        <select value={role} onChange={(e) => setRole(e.target.value as 'editor' | 'viewer')} aria-label="Invite as">
          <option value="editor">Can edit</option>
          <option value="viewer">Can view</option>
        </select>
        <button data-intent="join" type="button" className="btn" onClick={() => void make()}>
          <Link2 size={14} /> Make an invite link
        </button>
      </div>
      {made && (
        <div className="stack">
          <span className="pd-link">
            <code aria-label="Invite link">
              {made.url}
            </code>
            <CopyButton text={made.url} label="Copy link" />
          </span>
          <span className="pd-link">
            <span className="muted small">Invite password</span>
            <code aria-label="Invite password">{made.password}</code>
            <CopyButton text={made.password} label="Copy password" />
          </span>
          <p className="pd-hint">
            Send both to the person you invite, best by two ways (a chat and a call). The link opens in their Lanka app, which asks for the password and the name they join as. You see them only now.
          </p>
        </div>
      )}
      {invites.length > 0 && (
        <ul className="pd-members" aria-label="Invite links">
          {invites.map((i) => (
            <li key={i.id} className="pd-member">
              <span className="pd-member-who">
                <span>{ROLE_NAME[i.role]}</span>
                <Detail
                  tabbable
                  className="muted small"
                  tip={
                    <DetailCard
                      title={`An invite to ${ROLE_NAME[i.role].toLowerCase()}`}
                      rows={[
                        ['Uses left', String(i.usesLeft)],
                        ['Made', formatFullDateTime(i.createdAt)],
                        ['Expires', `${formatFullDateTime(i.expiresAt)} · ${relativeTime(i.expiresAt)}`],
                      ]}
                    >
                      Whoever opens it and types its password joins with this role, until it runs out or you revoke it
                    </DetailCard>
                  }
                >
                  {i.usesLeft === 1 ? 'One use left' : `${i.usesLeft} uses left`} · until {formatDate(i.expiresAt)}
                </Detail>
              </span>
              <button type="button" className="icon" title="Revoke this link" aria-label="Revoke this link" onClick={() => void revoke(i.id)}>
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** A host team's popover: where it is and what being in it means. */
export function TeamCard({ team, host, role }: { team: string; host: string; role?: 'admin' | 'member' }) {
  return (
    <DetailCard
      title={team}
      aside={role === 'admin' ? 'You’re its admin' : role ? 'You’re a member' : undefined}
      sub="A team on the host: only its people can be in its projects, and its admins invite and manage them."
      rows={[['Host', hostName(host)]]}
    />
  );
}

/** Project settings' Host section: Publish for a local project, members and invites for a hosted one. */
export function HostSection({ projectId, name }: { projectId: string; name: string }) {
  const hosted = useHostSync(projectId);
  const team = useProjects().find((p) => p.id === projectId)?.hosted?.team;
  return (
    <section className="pd-section" aria-label="Host">
      <h3 className="pd-head">
        {hosted && team ? (
          <Detail tabbable tip={<TeamCard team={team} host={hosted.host} />}>
            {`${team} on ${hostName(hosted.host)}`}
          </Detail>
        ) : hosted ? (
          `On ${hostName(hosted.host)}`
        ) : (
          'Host'
        )}
      </h3>
      {hosted ? <Members projectId={projectId} /> : <Publish projectId={projectId} name={name} />}
    </section>
  );
}

/** The canvas header's Invite on a hosted project. */
export function HostInviteDialog({ projectId, name, onClose }: { projectId: string; name: string; onClose(): void }) {
  return (
    <Modal title={`Invite to ${name}`} onClose={onClose} width={520}>
      <Members projectId={projectId} />
    </Modal>
  );
}
