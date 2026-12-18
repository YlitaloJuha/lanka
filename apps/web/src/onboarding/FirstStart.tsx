// First start: name and canvas controls, then optional agent setup when neither CLI is installed.

import { useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react';
import { ArrowRight, Check, Mouse, Touchpad, UserRound } from 'lucide-react';
import type { AiCli } from '@lanka/core';
import { setWheelMode, type WheelMode } from '../shell/wheel.ts';
import { api } from '../api.ts';
import { initials } from '../presence.ts';
import { Logo } from '../ui/Logo.tsx';
import { Field } from '../ui/Field.tsx';
import { LaunchCard } from '../ui/LaunchCard.tsx';

function WelcomeMark() {
  return (
    <div className="launch-map" aria-hidden>
      <svg width="208" height="36" viewBox="0 0 208 36">
        <path d="M32 10h20q6 0 6 4t6 4h80q6 0 6 4t6 4h20" stroke="currentColor" fill="none" strokeOpacity=".6" strokeWidth="1.5" />
        {[{ x: 2, y: 1 }, { x: 176, y: 17 }].map(({ x, y }) => (
          <g key={x} transform={`translate(${x} ${y})`}>
            <rect width="30" height="18" rx="4" fill="var(--accent-soft)" stroke="currentColor" strokeOpacity=".5" />
            <path d="M6 6h18M6 11h10" stroke="currentColor" strokeOpacity=".5" strokeWidth="2" strokeLinecap="round" />
            <circle cx={x === 2 ? 30 : 0} cy="9" r="2" fill="currentColor" />
          </g>
        ))}
      </svg>
      <Logo size={36} />
    </div>
  );
}

function NameInput(props: InputHTMLAttributes<HTMLInputElement> & { value: string }) {
  return (
    <label className="entry-box">
      <span className="launch-id" aria-hidden>
        <span className="launch-initials">{props.value.trim() ? initials(props.value) : <UserRound size={15} />}</span>
        <svg width="16" height="14" viewBox="0 0 16 14" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M1 2h13" />
          <path d="M1 7h10M1 12h6" opacity=".55" />
        </svg>
      </span>
      <input {...props} className="bare" />
    </label>
  );
}

const devices = [
  { mode: 'zoom', label: 'Mouse', icon: Mouse, hint: <>Scroll to zoom.<br />Right-drag to pan.</> },
  { mode: 'pan', label: 'Trackpad', icon: Touchpad, hint: <>Two-finger swipe to pan.<br />Pinch to zoom.</> },
] as const;

export function FirstStart({ onDone, providers }: { onDone(): void; providers(clis: AiCli[]): ReactNode }) {
  const [name, setName] = useState('');
  const [wheel, setWheel] = useState<WheelMode>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState<AiCli[]>();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!wheel || busy || !name.trim()) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.setName(name.trim());
      setWheelMode(wheel);
      const clis = await api.aiClis().then((r) => r.clis, () => []);
      if (!clis.some((c) => c.found) && clis.some((c) => c.canSetup)) setSetup(clis);
      else onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  if (setup) return (
    <main className="launch alone first-start first-providers">
      <LaunchCard title="Set up your agents" help="Choose one or both. You can always do this later in Settings." mark={<WelcomeMark />}>
        {providers(setup)}
      </LaunchCard>
    </main>
  );
  return (
    <main className="launch alone first-start">
      <LaunchCard title="Welcome to Lanka" help="Your workspace lives on this computer." mark={<WelcomeMark />}>
        <form className="launch-body" onSubmit={submit}>
          <Field label="What should Lanka call you?" {...(error ? { error } : {})}>
            <NameInput value={name} onChange={(e) => setName(e.target.value)} required autoFocus maxLength={100} autoComplete="name" placeholder="Your name" />
          </Field>
          <div className="field">
            <span className="small" id="device-label">How will you move around the canvas?</span>
            <div className="launch-device" role="group" aria-labelledby="device-label" aria-describedby="device-hint">
              {devices.map(({ mode, label, icon: Icon, hint }) => (
                <button key={mode} type="button" disabled={busy} aria-label={label} aria-describedby={`hint-${mode}`}
                  aria-pressed={wheel === mode} onClick={() => setWheel(mode)}>
                  <Icon size={20} aria-hidden />
                  <span>{label}</span>
                  <span className="device-check" aria-hidden>{wheel === mode && <Check size={12} strokeWidth={3} />}</span>
                  <span className="device-description" id={`hint-${mode}`}>{hint}</span>
                </button>
              ))}
            </div>
            <p className="field-hint" id="device-hint">You can change this later in Personalize.</p>
          </div>
          <button className="btn primary large" disabled={busy || !name.trim() || !wheel}>
            {busy ? 'Starting…' : 'Start'} {!busy && <ArrowRight size={16} aria-hidden />}
          </button>
        </form>
      </LaunchCard>
    </main>
  );
}
