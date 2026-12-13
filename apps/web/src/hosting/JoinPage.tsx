// `/join?host=…&token=…`: where the desktop app opens a link (`lanka://join`). One small card: "Join <project> on <host>",
// the invite password and "Join as" (this engine's person's name, or the account this computer has there already). A
// device link (Add a device, recovery) adds this computer to its account instead. The engine asks the host first.

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { LIMITS, type JoinCheck } from '@lanka/core';
import { api } from '../api.ts';
import { navigate, projectPath, useQueryParam } from '../router.ts';
import { ShellPortal, useShell } from '../shell/context.tsx';
import { announce } from '../ui/announce.ts';
import { Loading } from '../ui/Throbber.tsx';
import { Field } from '../ui/Field.tsx';
import { LaunchCard } from '../ui/LaunchCard.tsx';
import { hostName } from './host-sync.ts';

const ROLE = { editor: 'an editor', viewer: 'a viewer' } as const;

export function JoinPage() {
  const host = useQueryParam('host') ?? '';
  const token = useQueryParam('token') ?? '';
  const me = useShell().ctx.me;
  const [check, setCheck] = useState<JoinCheck>();
  const [error, setError] = useState<string>();
  const [password, setPassword] = useState('');
  const [name, setName] = useState(me.name);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError(undefined);
    api.checkJoin(host, token).then(setCheck, (e: Error) => setError(e.message));
  }, [host, token]);
  useEffect(load, [load]);

  const device = check?.kind === 'device';
  const teamOnly = check?.kind === 'team';
  const asName = check?.account?.name ?? (device ? check.name : name.trim());

  const join = async (e: FormEvent) => {
    e.preventDefault();
    if (!check) return;
    setBusy(true);
    setError(undefined);
    try {
      const joined = await api.join({ host: check.host, token, password: password.trim(), ...(check.account || device ? {} : { name: name.trim() }) });
      if (joined.projectId) {
        announce(`You joined ${joined.name}`);
        navigate(projectPath(joined.projectId, 'features'));
      } else if (joined.team) {
        announce(`You joined ${joined.team}`);
        navigate('/settings/accounts');
      } else {
        announce(`This computer is on ${joined.name}’s account now`);
        navigate('/settings/accounts');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const where = check ? hostName(check.host) : hostName(host);
  const title = !check ? (
    'Join a project'
  ) : device ? (
    <>
      Add this computer to <b>{check.name}</b> on <b>{where}</b>
    </>
  ) : teamOnly ? (
    <>
      Join <b>{check.team!.name}</b> on <b>{where}</b>
    </>
  ) : (
    <>
      Join <b>{check.project!.name}</b>
      {check.team && (
        <>
          {' '}
          in <b>{check.team.name}</b>
        </>
      )}{' '}
      on <b>{where}</b>
    </>
  );
  return (
    <main className="canvas-page launch" tabIndex={-1}>
      <ShellPortal slot="page">
        <h1 className="shell-head-title">{device ? 'Add this computer' : 'Join a project'}</h1>
      </ShellPortal>
      <section aria-label="Invite">
        <LaunchCard
          level={2}
          title={title}
          help={
            check && check.kind === 'project' ? (
              <>You’re invited as {ROLE[check.role!]}.</>
            ) : teamOnly ? (
              <>You join the team; its people can then add you to projects.</>
            ) : device ? (
              <>It signs in to that account with its own key; no password to remember.</>
            ) : undefined
          }
        >
          {!check && !error && <Loading label="Checking the invite…" />}
          {check &&
            (check.here ? (
              <div className="launch-body">
                <button type="button" className="btn primary large" autoFocus onClick={() => navigate(projectPath(check.project!.id, 'features'))}>
                  Open {check.project!.name}
                </button>
              </div>
            ) : (
              <form className="launch-body" onSubmit={join}>
                <Field label={device ? 'Password that came with the link' : 'Invite password'} hint="The person who sent the link has it: about eight letters and digits.">
                  <input
                    autoFocus
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    maxLength={64}
                    required
                    autoComplete="one-time-code"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="abcd-efgh"
                  />
                </Field>
                {device ? null : check.account ? (
                  <p className="launch-note">
                    You join as <b>{check.account.name}</b>, your account on {where}.
                  </p>
                ) : (
                  <Field label="Join as" hint="The name others on the project see.">
                    <input value={name} onChange={(e) => setName(e.target.value)} maxLength={LIMITS.title} required autoComplete="name" />
                  </Field>
                )}
                {error && (
                  <p className="form-error" role="alert">
                    {error}
                  </p>
                )}
                <button data-intent="join" className="btn primary large" disabled={busy || !password.trim() || !asName}>
                  {busy ? 'Joining…' : device ? 'Add this computer' : `Join as ${asName || '…'}`}
                </button>
              </form>
            ))}
          {!check && error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </LaunchCard>
      </section>
    </main>
  );
}
