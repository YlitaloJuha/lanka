// Paste a server invitation at /join or open a desktop link at /join?host=…&token=….
// Both preview through the engine before joining a team, a project or an existing account.

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { LIMITS, type JoinCheck } from '@lanka/core';
import { api } from '../api.ts';
import { projectPath, replacePath, useQueryParam } from '../router.ts';
import { ShellPortal, useShell } from '../shell/context.tsx';
import { announce } from '../ui/announce.ts';
import { Loading } from '../ui/Throbber.tsx';
import { Field } from '../ui/Field.tsx';
import { LaunchCard } from '../ui/LaunchCard.tsx';
import { SshAccess } from './SshAccess.tsx';
import { hostName } from './host-sync.ts';

const ROLE = { editor: 'an editor', viewer: 'a viewer' } as const;

type Invite = { host: string; token: string };

// Accept the host's public /join/<token> links. Match the desktop link rules in desktop-rs/src/links.rs.
function parseInvite(value: string): Invite | undefined {
  const url = URL.parse(value);
  if (!url || url.origin + url.pathname !== value) return;
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || (url.hostname.endsWith('.localhost') && url.hostname !== '.localhost');
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return;
  const token = /^\/join\/([\w-]{1,200})\/?$/.exec(url.pathname)?.[1];
  if (token) return { host: url.origin, token };
}

/** Address only. Opening the form never sends a desktop session to the server. */
function serverPage(text: string) {
  const value = text.trim();
  if (!value || /[?#@\\\s]/.test(value)) return;
  const url = URL.parse(value.includes('://') ? value : 'https://' + value);
  if (!url || url.pathname !== '/' || url.username || url.password) return;
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) return;
  return url.origin + '/#request';
}

function ServerAddress({ back }: { back(): void }) {
  const [value, setValue] = useState('');
  const href = serverPage(value);
  return (
    <LaunchCard level={2} title="Request access" help="Open your team’s server in your browser. An administrator reviews your request there.">
      <div className="launch-body">
        <Field label="Server address" error={value.trim() && !href ? 'Enter a domain such as team.example or its HTTPS address.' : undefined}>
          <input autoFocus inputMode="url" autoCapitalize="none" spellCheck={false} placeholder="team.example" maxLength={300} value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
        {href && <a className="btn primary large" target="_blank" rel="noopener noreferrer" href={href}>Open server</a>}
        <button type="button" className="btn large" onClick={back}>I have an invitation</button>
      </div>
    </LaunchCard>
  );
}

function PasswordLogin({ back }: { back(): void }) {
  const [address, setAddress] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const href = serverPage(address);
  const login = async (e: FormEvent) => {
    e.preventDefault();
    if (!href || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const account = await api.passwordLogin(new URL(href).origin, email.trim(), password);
      announce(`Signed in as ${account.name}`);
      replacePath('/settings/accounts');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <LaunchCard level={2} title="Sign in with password" help="Connect this computer to a server where you’ve already created a password.">
      <form className="launch-body" onSubmit={login}>
        <Field label="Server address" error={address.trim() && !href ? 'Enter a domain or HTTPS address.' : undefined}>
          <input autoFocus required inputMode="url" autoCapitalize="none" spellCheck={false} placeholder="team.example" maxLength={300} value={address} onChange={(e) => setAddress(e.target.value)} />
        </Field>
        <Field label="Email">
          <input required type="email" autoComplete="username" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password" hint="Forgot your password? Ask the server administrator for a reset link.">
          <input required type="password" autoComplete="current-password" maxLength={256} value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button data-intent="join" disabled={busy || !href || !email || !password} className="btn primary large">{busy ? 'Signing in…' : 'Sign in'}</button>
        <button type="button" className="btn large" disabled={busy} onClick={back}>I have a link</button>
      </form>
    </LaunchCard>
  );
}

function PasteInvite({ onPreview }: { onPreview(invite: Invite): void }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string>();
  const inviteField = useRef<HTMLInputElement>(null);
  const [request, setRequest] = useState(false);
  const [login, setLogin] = useState(false);
  if (login) return <PasswordLogin back={() => setLogin(false)} />;
  if (request) return <ServerAddress back={() => setRequest(false)} />;
  const preview = (e: FormEvent) => {
    e.preventDefault();
    const invite = parseInvite(value.trim());
    if (invite) onPreview(invite);
    else setError('Paste the full link, like https://team.example/join/abc123. Enter the password in the next step.');
  };
  return (
    <LaunchCard level={2} title="Join workspace" help="Paste a team, project or device link. You can review it before joining.">
      <form className="launch-body" onSubmit={preview}>
        <Field label="Invitation link" error={error}>
          <input
            ref={inviteField}
            autoFocus
            inputMode="url"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setError(undefined);
            }}
            required
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="https://team.example/join/…"
          />
        </Field>
        <button className="btn primary large" disabled={!value.trim()}>
          Preview invitation
        </button>
        <button type="button" className="btn large" onClick={() => setRequest(true)}>Request access</button>
        <button type="button" className="btn large" onClick={() => setLogin(true)}>Sign in with password</button>
      </form>
      <SshAccess onInvite={() => requestAnimationFrame(() => inviteField.current?.focus())} />
    </LaunchCard>
  );
}

export function JoinPage() {
  const host = useQueryParam('host');
  const token = useQueryParam('token');
  // Keep pasted tokens out of the address and history. A new desktop link starts a fresh form.
  return <JoinFlow key={JSON.stringify([host, token])} initial={host && token ? { host, token } : undefined} />;
}

function JoinFlow({ initial }: { initial?: Invite }) {
  const [invite, setInvite] = useState(initial);
  const reset = () => {
    if (initial) replacePath('/join');
    else setInvite(undefined);
  };
  return (
    <main className="canvas-page launch" tabIndex={-1}>
      <ShellPortal slot="page">
        <h1 className="shell-head-title">Join workspace</h1>
      </ShellPortal>
      <section aria-label="Invite">
        {invite ? <InvitePreview {...invite} onReset={reset} /> : <PasteInvite onPreview={setInvite} />}
      </section>
    </main>
  );
}

function InvitePreview({ host, token, onReset }: Invite & { onReset(): void }) {
  const me = useShell().ctx.me;
  const [check, setCheck] = useState<JoinCheck>();
  const [error, setError] = useState<string>();
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [name, setName] = useState(me.name);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    api.checkJoin(host, token).then(
      (result) => {
        if (active) setCheck(result);
      },
      (e: Error) => {
        if (active) setError(e.message);
      },
    );
    return () => {
      active = false;
    };
  }, [host, token, attempt]);

  const device = check?.kind === 'device';
  const personal = check?.personal === true;
  const teamOnly = check?.kind === 'team' || (personal && !check.project);
  const alreadyRegistered = personal && !!check.account;
  const asName = check?.account?.name ?? (device ? check.name : name.trim());

  const join = async (e: FormEvent) => {
    e.preventDefault();
    if (!check || busy) return;
    if (check.enroll && newPassword !== confirmation) {
      setError('The passwords don’t match.');
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const joined = await api.join({ host: check.host, token, password: password.trim(), ...(check.enroll ? { newPassword } : {}), ...(check.account || device ? {} : { name: name.trim() }) });
      // Closing Settings or going back must not restore a used invitation.
      if (joined.projectId) {
        announce(`You joined ${joined.name}`);
        replacePath(projectPath(joined.projectId, 'features'));
      } else {
        announce(joined.team ? `You joined ${joined.team}` : `This computer is on ${joined.name}’s account now`);
        replacePath('/settings/accounts');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const where = check ? hostName(check.host) : hostName(host);
  const title = !check ? (
    `Invitation on ${where}`
  ) : check.reset ? (
    <>Reset password for <b>{check.name}</b> on <b>{where}</b></>
  ) : device && !personal ? (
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
    <LaunchCard
      level={2}
      title={title}
      help={
        alreadyRegistered ? (
          <>You already have an account on this server. Ask the administrator to grant access to your existing account.</>
        ) : check?.reset ? (
          <>This signs out all computers and reconnects only this one. Your administrator cannot read the password you choose here.</>
        ) : personal ? (
          <><b>{check.name}</b>, you’re invited{check.role ? ' as ' + ROLE[check.role] : ''}. This invitation works once.</>
        ) : check && check.kind === 'project' ? (
          <>You’re invited as {ROLE[check.role!]}.</>
        ) : teamOnly ? (
          <>Team members can add you to projects once you join.</>
        ) : device ? (
          <>This computer signs in with its own key.</>
        ) : undefined
      }
    >
      {!check && !error && <Loading label="Checking the invite…" />}
      {check && !alreadyRegistered &&
        (check.here ? (
          <div className="launch-body">
            <button type="button" className="btn primary large" autoFocus onClick={() => replacePath(projectPath(check.project!.id, 'features'))}>
              Open {check.project!.name}
            </button>
          </div>
        ) : (
          <form className="launch-body" onSubmit={join}>
            <Field
              label={personal || check.enroll ? 'Invitation code' : device ? 'Password that came with the link' : 'Invite password'}
              hint={personal || check.enroll ? 'Enter the one-time password from your administrator.' : 'Ask the person who sent you the link for its password.'}
            >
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
            {check.enroll && (
              <>
                <Field label="New password" hint="Use at least 15 characters. Your password stays on this computer.">
                  <input required type="password" autoComplete="new-password" minLength={15} maxLength={256} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
                </Field>
                <Field label="Confirm password">
                  <input required type="password" autoComplete="new-password" maxLength={256} value={confirmation} onChange={(e) => setConfirmation(e.target.value)} />
                </Field>
              </>
            )}
            {device ? null : check.account ? (
              <p className="launch-note">
                You join as <b>{check.account.name}</b>, your account on {where}.
              </p>
            ) : (
              <Field label="Join as" hint="Already have an account here? Use Add a device on your signed-in computer.">
                <input value={name} onChange={(e) => setName(e.target.value)} maxLength={LIMITS.title} required autoComplete="name" />
              </Field>
            )}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <button data-intent="join" className="btn primary large" disabled={busy || !password.trim() || !asName}>
              {busy ? 'Connecting…' : check.reset ? 'Reset password' : device && !personal ? 'Add this computer' : `Join as ${asName || '…'}`}
            </button>
          </form>
        ))}
      {!check && error && (
        <div className="launch-body">
          <p className="form-error" role="alert">
            {error}
          </p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setError(undefined);
              setAttempt(attempt + 1);
            }}
          >
            Try again
          </button>
        </div>
      )}
      <button type="button" className="btn" disabled={busy} onClick={onReset}>
        Use another link
      </button>
    </LaunchCard>
  );
}
