// The engine owns one tunnel. The app only exchanges public keys, profile settings and status.
import { useEffect, useState } from 'react';
import { KeyRound, LockKeyhole } from 'lucide-react';
import type { SshAction, SshProfile, SshStatus } from '@lanka/core';
import { api } from '../api.ts';
import { askConfirm } from '../ui/confirm.tsx';
import { CopyButton } from '../ui/CopyButton.tsx';
import { Field } from '../ui/Field.tsx';
import { Modal } from '../ui/Modal.tsx';
import { Pill } from '../ui/Pill.tsx';
import { Loading } from '../ui/Throbber.tsx';

const server = 'http://127.0.0.1:3400';
const states = {
  off: ['Off', 'neutral'],
  connecting: ['Connecting', 'running'],
  connected: ['Connected', 'ok'],
  retrying: ['Retrying', 'warn'],
  paused: ['Paused', 'warn'],
} as const;

export function SshAccess({ onInvite }: { onInvite(): void }) {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<SshStatus>();
  const [error, setError] = useState<string>();
  const [readError, setReadError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [startAuto, setStartAuto] = useState(false);
  const [editing, setEditing] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const status = info?.status ?? 'off';
  const config = info?.config;
  const connected = status === 'connected';
  const active = connected || status === 'connecting' || status === 'retrying';
  const [label, tone] = states[status];

  useEffect(() => {
    if (busy) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await api.ssh();
        if (!live) return;
        setReadError(undefined);
        setInfo(next);
        if (next.config || next.status !== 'off') timer = setTimeout(poll, next.status === 'connecting' || next.status === 'retrying' ? 1500 : 5000);
      } catch (e) {
        if (live) setReadError((e as Error).message);
      }
    };
    void poll();
    return () => { live = false; clearTimeout(timer); };
  }, [open, busy, refresh]);

  const run = async (action: SshAction) => {
    if (busy) return;
    if (action.action === 'forget') {
      const question = 'Forget this SSH tunnel and delete its key from this computer? To set it up again, an administrator must authorize a new public key.';
      if (!await askConfirm(question, { ok: 'Forget tunnel', danger: true })) return;
    }
    setBusy(true);
    setError(undefined);
    try {
      setInfo(await api.ssh(action));
      setStartAuto(false);
      setEditing(false);
      setReadError(undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className="btn ssh-open" onClick={() => { setOpen(true); setError(undefined); setStartAuto(false); setEditing(false); }}>
        <LockKeyhole size={14} aria-hidden /> SSH tunnel
        {info && (config || active) && <Pill tone={tone}>{label}</Pill>}
      </button>
      {open && (
        <Modal title="SSH tunnel" width={488} onClose={() => setOpen(false)}>
          <div className="stack ssh-body">
            {readError ? (
              <>
                <p className="form-error" role="alert">{readError}</p>
                <button type="button" className="btn" onClick={() => setRefresh((n) => n + 1)}>Retry status</button>
              </>
            ) : !info ? <Loading /> : (
              <>
                {config || active ? (
                  <>
                    <div className="ssh-summary" role="status">
                      <Pill tone={tone}>{label}</Pill>
                      {config && <code>{config.user}@{config.host}:{config.port}</code>}
                    </div>
                    {active && config && <p className="h-hint">{config.auto ? 'Starts when Lanka opens.' : 'Starts manually.'} Lanka retries interrupted connections automatically.</p>}
                    {!active && !editing && config && !config.auto && (
                      <label className="check"><input type="checkbox" checked={startAuto} onChange={(e) => setStartAuto(e.target.checked)} /> Connect when Lanka starts</label>
                    )}
                  </>
                ) : (
                  <p>Use this option if your administrator gave you SSH access to a private Lanka server.</p>
                )}
                {info.message && <p role="status" className="h-hint">{info.message}</p>}
                {connected && (
                  <>
                    <p>Use an invitation for <code>{server}</code> or request access on the server.</p>
                    <div className="ssh-actions">
                      <button type="button" className="btn primary" onClick={() => { setOpen(false); onInvite(); }}>Paste an invitation</button>
                      <a className="btn" href={server + '/#request'} target="_blank" rel="noopener noreferrer">Request access</a>
                    </div>
                  </>
                )}
                {config ? (
                  <details className="ssh-keys">
                    <summary>View public keys</summary>
                    <strong>Server public key</strong>
                    <code className="ssh-key">{config.hostKey}</code>
                    {info.publicKey && <PublicKey value={info.publicKey} />}
                  </details>
                ) : info.publicKey && <PublicKey value={info.publicKey} />}
                {!config && !active && (
                  <>
                    <p className="h-hint">Lanka keeps a dedicated private key in a protected file on this computer, separate from the key vault and without a passphrase. Ask for forwarding access only to <code>127.0.0.1:3400</code>.</p>
                    {!info.publicKey ? (
                      <button type="button" className="btn primary" disabled={busy} onClick={() => void run({ action: 'key' })}>
                        <KeyRound size={14} aria-hidden /> Create SSH key
                      </button>
                    ) : <SshSetup busy={busy} run={run} publicKey={info.publicKey} />}
                  </>
                )}
                {editing && !active && config && info.publicKey && (
                  <>
                    <p className="h-hint">Correct the connection details before joining. You can’t change servers while an account or project uses this tunnel.</p>
                    <SshSetup busy={busy} run={run} publicKey={info.publicKey} initial={config} />
                  </>
                )}
                {error && <p role="alert" className="form-error">{error}</p>}
                {(config || active || info.publicKey) && (
                  <div className="ssh-actions">
                    {active && <button type="button" className="btn" disabled={busy} onClick={() => void run({ action: 'stop' })}>Stop tunnel</button>}
                    {config && !editing && !connected && status !== 'connecting' && (
                      <button type="button" className="btn primary" disabled={busy} onClick={() => void run(startAuto ? { ...config, action: 'connect', auto: true } : { action: 'reconnect' })}>Reconnect</button>
                    )}
                    {config && !active && info.publicKey && (
                      <button type="button" className="btn" disabled={busy} onClick={() => { setEditing(!editing); setError(undefined); }}>{editing ? 'Cancel' : 'Edit details'}</button>
                    )}
                    {config && !info.publicKey && <button type="button" className="btn" disabled={busy} onClick={() => void run({ action: 'key' })}>Show public key</button>}
                    <button type="button" className="btn ghost" disabled={busy} onClick={() => void run({ action: 'forget' })}>Forget tunnel…</button>
                  </div>
                )}
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

function PublicKey({ value }: { value: string }) {
  return (
    <div>
      <div className="ssh-summary">
        <strong>This computer’s public key</strong>
        <CopyButton text={value} label="Copy key" />
      </div>
      <code className="ssh-key">{value}</code>
      <p className="h-hint">Send this public key to the administrator for authorization.</p>
    </div>
  );
}

function SshSetup({ busy, run, publicKey, initial }: { initial?: SshProfile; publicKey: string; busy: boolean; run(action: SshAction): Promise<void> }) {
  const [host, setHost] = useState(initial?.host ?? '');
  const [user, setUser] = useState(initial?.user ?? '');
  const [port, setPort] = useState(String(initial?.port ?? 22));
  const [hostKey, setHostKey] = useState(initial?.hostKey ?? '');
  const [auto, setAuto] = useState(initial?.auto ?? true);
  const validKey = /^ssh-ed25519[ \t]+[A-Za-z0-9+/]+={0,2}(?:[ \t]+[^\r\n]*)?$/.test(hostKey.trim());
  const ownKey = validKey && hostKey.trim().split(/\s+/)[1] === publicKey.trim().split(/\s+/)[1];
  const keyError = ownKey ? 'That’s this computer’s key. Ask the administrator for the server key.' : hostKey.trim() && !validKey ? 'Paste the full ssh-ed25519 key, including its type.' : undefined;
  const ready = validKey && !ownKey && host.trim() && user.trim() && Number.isInteger(Number(port)) && +port >= 1 && +port <= 65535;
  return (
    <form className="stack" onSubmit={(e) => {
      e.preventDefault();
      if (ready && !busy) void run({ action: 'connect', host: host.trim(), user: user.trim(), port: Number(port), hostKey: hostKey.trim(), auto });
    }}>
      <div className="ssh-address">
        <Field label="SSH host">
          <input required placeholder="server.example" value={host} autoCapitalize="none" spellCheck={false} autoComplete="off" onChange={(e) => setHost(e.target.value)} />
        </Field>
        <Field label="Port">
          <input required type="number" min={1} max={65535} value={port} onChange={(e) => setPort(e.target.value)} />
        </Field>
      </div>
      <Field label="SSH username">
        <input required value={user} autoCapitalize="none" spellCheck={false} autoComplete="off" onChange={(e) => setUser(e.target.value)} />
      </Field>
      <Field label="Server public key" hint="Verify this key with your administrator before connecting." error={keyError}>
        <input required placeholder="ssh-ed25519 AAAA…" value={hostKey} spellCheck={false} autoComplete="off" onChange={(e) => setHostKey(e.target.value)} />
      </Field>
      <label className="check"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Connect when Lanka starts</label>
      <button className="btn primary" disabled={!ready || busy}>Connect tunnel</button>
    </form>
  );
}
