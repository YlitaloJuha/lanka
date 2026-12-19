// Access requests and one-person setup links. Only the link can be delivered by email.
import { useState } from 'react';
import { RefreshCw, UserPlus } from 'lucide-react';
import { Field } from '../../web/src/ui/Field.tsx';
import { askConfirm, askConfirmWith } from '../../web/src/ui/confirm.tsx';
import { call, remote, type LinkMade, type Project, type Team } from './api.ts';
import { Block, Empty, FormDialog, Loading, PageHead, href, roleWord, useAdmin, useLoad, when } from './ui.tsx';

interface Recipient {
  id: string;
  name: string;
  email: string;
}

interface AccessRequest extends Recipient {
  message: string;
  createdAt: string;
}

interface PersonalInvite extends Recipient {
  team: string;
  project?: string | null;
  role?: string | null;
  expiresAt: string;
}

interface InboxData {
  requests: AccessRequest[];
  invitations: PersonalInvite[];
}

export function useInbox(open: boolean) {
  const list = useLoad(() => remote ? call<InboxData>('requests.list') : Promise.resolve(undefined), String(open));
  const mail = useLoad(() => remote ? call<{ configured: boolean; passwords: boolean }>('mail.status') : Promise.resolve(undefined));
  return { ...list, canEmail: mail.data?.configured === true, passwords: mail.data?.passwords === true };
}

export type Inbox = ReturnType<typeof useInbox>;

type Issued = Recipient & LinkMade & { delivery: 'sent' | 'failed' | 'manual' };

function invitation(made: Issued) {
  return {
    title: `Invitation for ${made.name}`,
    made,
    code: true,
    warning: made.delivery === 'failed' ? 'Email delivery could not be confirmed. If the link hasn’t arrived, send this same link manually.' : undefined,
    what: made.delivery === 'sent'
      ? `Lanka emailed the link to ${made.email}. Give the code separately, for example by phone.`
      : `Share the link only with ${made.email}. Give the code separately, for example by phone.`,
  };
}

const emailOption = 'Email the link';

export function Access({ inbox }: { inbox: Inbox }) {
  const { act, say, showLink } = useAdmin();
  const [dialog, setDialog] = useState<AccessRequest | 'new'>();
  const { data, error, reload, canEmail } = inbox;
  const teams = useLoad(() => call<{ teams: Team[] }>('teams.list'));
  const [busy, setBusy] = useState(false);
  const change = async (item: Recipient, action: 'Replace' | 'Revoke' | 'Decline') => {
    const message = {
      Replace: `Replace the invitation for ${item.email}? The current link will stop working. Verify the recipient and give them the new code separately.`,
      Revoke: `Revoke the invitation for ${item.email}? Their link and code will stop working.`,
      Decline: `Decline the request from ${item.email}? Lanka will delete the request without sending an email.`,
    };
    let emailLink = false;
    if (action === 'Replace' && canEmail) {
      const confirmed = await askConfirmWith(message.Replace, { ok: action, check: emailOption });
      if (!confirmed) return;
      emailLink = confirmed.checked;
    } else if (!(await askConfirm(message[action], { ok: action, danger: action !== 'Replace' }))) return;
    setBusy(true);
    await act(async () => {
      if (action === 'Replace') showLink(invitation(await call('requests.resend', { id: item.id, emailLink })));
      else {
        await call(action === 'Decline' ? 'requests.decline' : 'requests.revoke', { id: item.id });
        say(action === 'Decline' ? 'Request declined.' : 'Invitation revoked.');
      }
      reload();
    });
    setBusy(false);
  };
  const choices = teams.data?.teams;
  return (
    <>
      <PageHead title="Access requests">
        <button className="btn" onClick={() => { reload(); teams.reload(); }}>
          <RefreshCw size={14} /> Refresh
        </button>
        <button className="btn primary" disabled={!choices?.length} onClick={() => setDialog('new')}>
          <UserPlus size={14} /> Invite person
        </button>
      </PageHead>
      <div className="page-body">
        {teams.error && <Loading error={teams.error} />}
        {choices?.length === 0 && <Empty><a href={href('teams')}>Create a team</a> before inviting anyone.</Empty>}
        {(!data || error) && <Loading error={error} />}
        {data && (
          <>
            <Block title="Waiting for approval">
              {!data.requests.length ? <Empty>No requests waiting.</Empty> : data.requests.map((request) => (
                <article key={request.id} className="access-item">
                  <div>
                    <strong>{request.name}</strong>
                    <div>{request.email}</div>
                    {request.message && <p>{request.message}</p>}
                    <small>Requested {when(request.createdAt)}</small>
                  </div>
                  <div className="page-actions">
                    <button className="btn" disabled={busy} onClick={() => change(request, 'Decline')}>Decline</button>
                    <button className="btn primary" disabled={busy || !choices?.length} onClick={() => setDialog(request)}>Review</button>
                  </div>
                </article>
              ))}
            </Block>
            <Block title="Personal invitations">
              {!data.invitations.length ? <Empty>No outstanding personal invitations.</Empty> : data.invitations.map((item) => (
                <article key={item.id} className="access-item">
                  <div>
                    <strong>{item.name}</strong>
                    <div>{item.email}</div>
                    <p>{item.team}{item.project && ` · ${item.project} · ${roleWord(item.role ?? 'viewer')}`}</p>
                    <small>Expires {when(item.expiresAt)}</small>
                  </div>
                  <div className="page-actions">
                    <button className="btn" disabled={busy} onClick={() => change(item, 'Replace')}>Replace</button>
                    <button className="btn danger" disabled={busy} onClick={() => change(item, 'Revoke')}>Revoke</button>
                  </div>
                </article>
              ))}
            </Block>
          </>
        )}
      </div>
      {choices?.length && dialog ? (
        <PersonalInvitation teams={choices} canEmail={canEmail} request={dialog === 'new' ? undefined : dialog} onClose={() => setDialog(undefined)} reload={reload} />
      ) : null}
    </>
  );
}

export function PersonalInvitation({ teams, request, initialTeam, canEmail, onClose, reload }: {
  teams: Team[];
  request?: AccessRequest;
  initialTeam?: string;
  canEmail: boolean;
  onClose(): void;
  reload(): void;
}) {
  const { showLink } = useAdmin();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [emailLink, setEmailLink] = useState(false);
  const [team, setTeam] = useState(initialTeam ?? teams[0]!.id);
  const [project, setProject] = useState('');
  const [role, setRole] = useState('viewer');
  const { data, error } = useLoad(() => call<{ projects: Project[] }>('teams.projects', { team }), team);
  const submit = async () => {
    const access = { team, ...(project ? { project, role } : {}), emailLink: canEmail && emailLink };
    const made = request
      ? await call<Issued>('requests.approve', { id: request.id, ...access })
      : await call<Issued>('requests.invite', { name: name.trim(), email: email.trim(), ...access });
    showLink(invitation(made));
    reload();
  };
  return (
    <FormDialog title={request ? 'Review access request' : 'Invite person'} ok={request ? 'Approve and invite' : 'Create invitation'} submit={submit}
      disabled={!data && !error || (!request && (!name.trim() || !email.trim()))} onClose={onClose} kind="create">
      {request ? (
        <div className="request-info">
          <strong>{request.name}</strong>
          <div>{request.email}</div>
          {request.message && <p>{request.message}</p>}
        </div>
      ) : (
        <>
          <Field label="Name">
            <input data-autofocus value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} />
          </Field>
          <Field label="Email">
            <input type="email" required value={email} onChange={(e) => { setEmail(e.target.value); setEmailLink(false); }} maxLength={254} />
          </Field>
        </>
      )}
      <Field label="Team">
        <select value={team} onChange={(e) => { setTeam(e.target.value); setProject(''); setRole('viewer'); }}>
          {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </Field>
      <Field label="Project" hint={project ? 'Includes all canvases in this project.' : 'Team membership alone gives no project access.'} error={error}>
        <select value={project} disabled={!data} onChange={(e) => { setProject(e.target.value); setRole('viewer'); }}>
          <option value="">Team only</option>
          {data?.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </Field>
      {project && (
        <Field label="Role">
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="viewer">Viewer</option>
            <option value="editor">Editor</option>
          </select>
        </Field>
      )}
      {canEmail && (
        <label className="check">
          <input type="checkbox" checked={emailLink} onChange={(e) => setEmailLink(e.target.checked)} />
          {emailOption}
        </label>
      )}
      <p className="warn-note">
        Verify the recipient first. Lanka does not check the email address.{' '}
        {canEmail && emailLink ? 'Lanka will email only the link. Give the code separately.' : 'Send the single-use link and code separately.'}
      </p>
    </FormDialog>
  );
}
