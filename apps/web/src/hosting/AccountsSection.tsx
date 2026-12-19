// Settings → Accounts (the desktop app): the team hosts this computer has accounts on. An account comes from joining with an
// invite link and its password; this computer then signs in with its own key, so Sign in needs nothing typed. Add a device
// gives a link and password for another computer of yours; Devices lists and revokes them.
// The engine keeps keys and sessions; none reach the page.

import { useCallback, useEffect, useState } from 'react';
import { Laptop, Link2, LogIn, LogOut, MonitorSmartphone, Trash2 } from 'lucide-react';
import { type DeviceLinkMade, type HostAccountInfo, type HostDevice } from '@lanka/core';
import { api } from '../api.ts';
import { navigate } from '../router.ts';
import { Detail } from '../ui/Detail.tsx';
import { SshAccess } from './SshAccess.tsx';
import { TeamCard } from './HostProject.tsx';
import { announce } from '../ui/announce.ts';
import { askConfirm } from '../ui/confirm.tsx';
import { CopyButton } from '../ui/CopyButton.tsx';
import { formatTime, relativeTime } from '../ui/dates.ts';
import { Field } from '../ui/Field.tsx';
import { Modal } from '../ui/Modal.tsx';
import { Pill } from '../ui/Pill.tsx';
import { Loading } from '../ui/Throbber.tsx';

const bare = (host: string) => host.replace(/^https:\/\//, '');

const SIGNED_OUT: Record<NonNullable<HostAccountInfo['reason']>, string> = {
  'signed-out': 'You signed out.',
  ended: 'The host ended your session.',
  restart: 'Lanka restarted without safe storage: this computer’s key is gone.',
};

/** Add a device: a link and password, 15 minutes, for another computer of the person's. */
function AddDeviceDialog({ account, onClose }: { account: HostAccountInfo; onClose(): void }) {
  const [made, setMade] = useState<DeviceLinkMade>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    api.deviceLink(account.id).then(setMade, (e: Error) => setError(e.message));
  }, [account.id]);
  return (
    <Modal title="Add a device" onClose={onClose} width={480}>
      <div className="stack">
        <p className="small">
          On your other computer, open Join workspace in Settings → Accounts, paste the link and enter the password. It adds that computer to your account on <code>{bare(account.host)}</code>.
        </p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {!made && !error && <Loading label="Making a link…" />}
        {made && (
          <>
            <Field label="Link">
              <div className="h-row">
                <input readOnly value={made.url} aria-label="Link" spellCheck={false} />
                <CopyButton text={made.url} label="Copy link" />
              </div>
            </Field>
            <Field label="Password">
              <div className="h-row">
                <input readOnly value={made.password} aria-label="Password" style={{ fontFamily: "var(--mono)" }} spellCheck={false} />
                <CopyButton text={made.password} label="Copy password" />
              </div>
            </Field>
            <p className="h-hint">Works once, until {formatTime(made.expiresAt)}.</p>
          </>
        )}
        <div className="modal-foot">
          <button type="button" className="btn primary" data-autofocus onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** The computers that sign in to an account; any but this one can be revoked. */
function DevicesDialog({ account, onClose }: { account: HostAccountInfo; onClose(): void }) {
  const [devices, setDevices] = useState<HostDevice[]>();
  const [error, setError] = useState<string>();
  const load = useCallback(() => api.accountDevices(account.id).then((r) => setDevices(r.devices), (e: Error) => setError(e.message)), [account.id]);
  useEffect(() => {
    void load();
  }, [load]);
  const revoke = async (d: HostDevice) => {
    if (!(await askConfirm(`Revoke ${d.name}? It can’t sign in to your account on ${bare(account.host)} any more.`, { ok: 'Revoke', danger: true }))) return;
    try {
      await api.revokeDevice(account.id, d.id);
      announce(`${d.name} revoked`);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal title={`Devices on ${bare(account.host)}`} onClose={onClose} width={480}>
      <div className="stack">
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {!devices && !error && <Loading />}
        {devices && (
          <ul className="acct-list" aria-label="Devices">
            {devices.map((d) => (
              <li key={d.id} className="acct-row">
                <div className="acct-who">
                  <span className="acct-name">
                    <Laptop size={14} /> {d.name}
                  </span>
                  <span className="acct-meta">{d.usedAt ? `Signed in ${relativeTime(d.usedAt)}` : `Added ${relativeTime(d.createdAt)}`}</span>
                </div>
                {d.here ? (
                  <Pill tone="neutral">This computer</Pill>
                ) : (
                  <div className="acct-actions">
                    <button type="button" className="btn small" onClick={() => void revoke(d)}>
                      Revoke
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="modal-foot">
          <button type="button" className="btn primary" data-autofocus onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </Modal>
  );
}

function stateOf(a: HostAccountInfo) {
  if (a.state === 'signed-out') return <Pill tone="neutral">Signed out</Pill>;
  if (a.offline) return <Pill tone="warn" title="Lanka couldn't reach the host just now. You stay signed in.">Can't reach host</Pill>;
  return <Pill tone="ok">Signed in</Pill>;
}

export function AccountsSection() {
  const [accounts, setAccounts] = useState<HostAccountInfo[]>();
  const [keeps, setKeeps] = useState(true);
  const [error, setError] = useState<string>();
  const [dialog, setDialog] = useState<{ kind: 'device' | 'devices'; account: HostAccountInfo }>();
  const [busy, setBusy] = useState<string>();

  const load = useCallback(
    (check: boolean) =>
      api.accounts(check).then(
        (r) => (setAccounts(r.accounts), setKeeps(r.keeps), setError(undefined)),
        (e: Error) => setError(e.message),
      ),
    [],
  );
  useEffect(() => {
    void load(false).then(() => load(true));
  }, [load]);

  const put = (a: HostAccountInfo) => setAccounts((list) => (list?.some((x) => x.id === a.id) ? list.map((x) => (x.id === a.id ? a : x)) : [...(list ?? []), a]));

  const act = async (a: HostAccountInfo, run: () => Promise<void>) => {
    setBusy(a.id);
    setError(undefined);
    try {
      await run();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };
  const signIn = (a: HostAccountInfo) =>
    act(a, async () => {
      put(await api.accountSignIn(a.id));
      announce(`Signed in to ${bare(a.host)}`);
    });
  const signOut = (a: HostAccountInfo) =>
    act(a, async () => {
      put(await api.accountSignOut(a.id));
      announce(`Signed out of ${bare(a.host)}`);
    });
  const remove = async (a: HostAccountInfo) => {
    if (!(await askConfirm(`Remove ${a.name} on ${bare(a.host)} from this computer? Its key goes; to come back, ask for an invite or use Add a device on another computer.`, { ok: 'Remove', danger: true }))) return;
    await act(a, async () => {
      await api.removeAccount(a.id);
      setAccounts((list) => list?.filter((x) => x.id !== a.id));
      announce(`${bare(a.host)} removed`);
    });
  };

  return (
    <div className="acct">
      <div className="ssh-actions">
        <button type="button" className="btn" onClick={() => navigate('/join')}>
          <Link2 size={14} aria-hidden /> Join workspace
        </button>
        <SshAccess onInvite={() => navigate('/join')} />
      </div>
      {!keeps && <p className="h-hint">This computer has no safe storage for keys, so its accounts last until Lanka stops.</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {!accounts ? (
        !error && <Loading />
      ) : accounts.length === 0 ? (
        <p className="h-hint">No accounts yet. Ask a teammate for an invitation link and its password.</p>
      ) : (
        <ul className="acct-list" aria-label="Accounts">
          {accounts.map((a) => (
            <li key={a.id} className="acct-row" aria-label={`${a.name} on ${bare(a.host)}`}>
              <div className="acct-who">
                <span className="acct-name">{a.name}</span>
                <span className="acct-meta">
                  <code>{bare(a.host)}</code>
                  {a.teams?.map((t, i) => (
                    <span key={t.id}>
                      {i === 0 ? ' · ' : ', '}
                      <Detail tip={<TeamCard team={t.name} host={a.host} role={t.role} />}>{t.role === 'admin' ? `${t.name} (admin)` : t.name}</Detail>
                    </span>
                  ))}
                </span>
                {a.state === 'signed-out' && a.reason && <span className="acct-meta">{SIGNED_OUT[a.reason]}</span>}
                {a.state === 'signed-in' && a.checkedAt && <span className="acct-meta">Checked {relativeTime(a.checkedAt)}</span>}
              </div>
              {stateOf(a)}
              <div className="acct-actions">
                {a.state === 'signed-in' ? (
                  <>
                    <button type="button" className="btn small" onClick={() => setDialog({ kind: 'device', account: a })} disabled={busy === a.id}>
                      <MonitorSmartphone size={14} /> Add a device…
                    </button>
                    <button type="button" className="btn small" onClick={() => setDialog({ kind: 'devices', account: a })} disabled={busy === a.id}>
                      Devices…
                    </button>
                    <button type="button" className="btn small" onClick={() => void signOut(a)} disabled={busy === a.id}>
                      <LogOut size={14} /> Sign out
                    </button>
                  </>
                ) : (
                  <>
                    {a.key && (
                      <button type="button" className="btn small" onClick={() => void signIn(a)} disabled={busy === a.id}>
                        <LogIn size={14} /> Sign in
                      </button>
                    )}
                    <button type="button" className="icon" aria-label={`Remove ${a.name} on ${bare(a.host)}`} title="Remove" onClick={() => void remove(a)} disabled={busy === a.id}>
                      <Trash2 size={15} />
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {dialog?.kind === 'device' && <AddDeviceDialog account={dialog.account} onClose={() => setDialog(undefined)} />}
      {dialog?.kind === 'devices' && <DevicesDialog account={dialog.account} onClose={() => setDialog(undefined)} />}
    </div>
  );
}
