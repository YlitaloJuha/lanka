// Status pills: colour plus shape, so a state reads without colour too.

import type { ReactNode } from 'react';
import { Circle, CircleCheck, CircleX, Info, LoaderCircle, TriangleAlert } from 'lucide-react';
import { useBump } from '../motion.ts';
import './admin.css';

export type Tone = 'ok' | 'warn' | 'error' | 'info' | 'neutral' | 'running';

const SHAPE: Record<Tone, typeof Circle> = { ok: CircleCheck, warn: TriangleAlert, error: CircleX, info: Info, neutral: Circle, running: LoaderCircle };

/** A state in colour plus shape, so it reads without colour too; it pulses when the tone changes. */
export function Pill({ tone, children, title }: { tone: Tone; children: ReactNode; title?: string }) {
  const Shape = SHAPE[tone];
  const ref = useBump<HTMLSpanElement>(tone);
  return (
    <span ref={ref} className={`lk-pill is-${tone}`} title={title}>
      <Shape size={12} aria-hidden className={tone === 'running' ? 'lk-spin' : undefined} />
      {children}
    </span>
  );
}
