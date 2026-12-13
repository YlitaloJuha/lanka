// Lanka's first start: the person's name; then the New canvas prompt (App.tsx). Claude Code and hosts wait in Settings.

import { useState, type FormEvent } from 'react';
import { api } from '../api.ts';
import { Field } from '../ui/Field.tsx';
import { LaunchCard } from '../ui/LaunchCard.tsx';

export function FirstStart({ onDone }: { onDone(): void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await api.setName(name.trim());
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <main className="launch alone">
      <LaunchCard title="Welcome to Lanka" help="It runs on this computer, just for you.">
        <form className="launch-body" onSubmit={submit}>
          <Field label="What should Lanka call you?" {...(error ? { error } : {})}>
            <input value={name} onChange={(e) => setName(e.target.value)} required autoFocus maxLength={100} autoComplete="name" placeholder="Your name" />
          </Field>
          <button className="btn primary large" disabled={busy || !name.trim()}>
            {busy ? 'Starting…' : 'Start'}
          </button>
        </form>
      </LaunchCard>
    </main>
  );
}
