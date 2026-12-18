import { useState, type FormEvent } from 'react';
import { Check, ExternalLink } from 'lucide-react';
import type { AiCli, AiSetup } from '@lanka/core';
import { api } from '../api.ts';
import { CopyButton } from '../ui/CopyButton.tsx';
import { Field } from '../ui/Field.tsx';

const STAGES = {
  downloading: [0, 'Downloading installer…'],
  installing: [0, 'Installing…'],
  verifying: [0, 'Verifying installation…'],
  checking: [1, 'Checking sign-in…'],
  queued: [1, 'Up next'],
  'signing-in': [1, 'Waiting for browser sign-in'],
  'awaiting-code': [1, 'Waiting for a code'],
  connecting: [2, 'Connecting to Lanka…'],
} as const;

export function setupStage(setup?: AiSetup) {
  if (!setup || setup.phase === 'ready' || setup.phase === 'failed' || setup.phase === 'cancelled') return;
  return STAGES[setup.phase];
}

function SignInCode({ cli }: { cli: AiCli }) {
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (sending || !code.trim()) return;
    setSending(true);
    setError(undefined);
    try {
      await api.aiSetupCode(cli.id, code.trim());
      setCode('');
    } catch (e) {
      setError((e as Error).message);
      setSending(false);
    }
  };
  return (
    <form className="ai-row ai-code" onSubmit={submit}>
      <Field label={`Authorization code for ${cli.name}`} error={error}>
        <input type="password" autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={4096} placeholder="Paste the code from your browser" value={code}
          disabled={sending} onChange={(e) => setCode(e.target.value)} />
      </Field>
      <button className="btn primary" type="submit" disabled={sending || !code.trim()} aria-label={`Submit code for ${cli.name}`}>
        {sending ? 'Submitting…' : 'Submit code'}
      </button>
    </form>
  );
}

export function SetupSteps({ cli }: { cli: AiCli }) {
  const stage = setupStage(cli.setup);
  if (!stage || !cli.setup) return null;
  const [index] = stage;
  const { phase, url } = cli.setup;
  const browser = phase === 'signing-in' || phase === 'awaiting-code';
  const link = browser && url && url.startsWith('https://') ? url : undefined;
  return (
    <div className="ai-progress">
      <ol aria-label={`Setup for ${cli.name}`}>
        {['Install', 'Sign in', 'Connect to Lanka'].map((step, i) => (
          <li key={step} aria-current={index === i ? 'step' : undefined} className={index > i ? 'is-complete' : ''}>
            <span aria-hidden>{index > i ? <Check size={12} /> : i + 1}</span> {step}
          </li>
        ))}
      </ol>
      {phase === 'queued' && <p>Finish signing in to the other provider first.</p>}
      {browser && (
        <div className="ai-row">
          <span className="ai-grow">Finish signing in to {cli.name} in your browser.</span>
          {link && <>
            <a className="btn small" href={link} target="_blank" rel="noreferrer" aria-label={`Open sign-in for ${cli.name}`}>
              Open sign-in <ExternalLink size={13} aria-hidden />
            </a>
            <CopyButton text={link} name={`Copy sign-in link for ${cli.name}`} label="Copy link" />
          </>}
        </div>
      )}
      {phase === 'awaiting-code' && <SignInCode key={link} cli={cli} />}
    </div>
  );
}
