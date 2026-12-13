// Asked once per browser, when it has a look of its own and the account another: nothing changes until the person answers.

import type { CSSProperties } from 'react';
import { Palette } from 'lucide-react';
import type { LookChoices } from '@lanka/core';
import { ACCENTS, SURFACES } from './look-colours.ts';
import { answerLookQuestion } from './look-sync.ts';

export function LookQuestion({ account, style }: { account: LookChoices; style?: CSSProperties }) {
  const accent = account.accent ?? ACCENTS[0].hex;
  const surface = account.tint ?? SURFACES.find((s) => s.id === (account.surfaces ?? 'cool'))!.swatch;
  return (
    <aside className="tip-card" role="status" aria-label="Which look to keep" style={style}>
      <Palette size={16} className="tip-icon" aria-hidden />
      <div className="tip-body">
        <b>This browser has its own look</b>
        <p>
          Your account has another one{' '}
          <span className="look-dot" style={{ background: accent }} aria-hidden="true" /> <span className="look-dot" style={{ background: surface }} aria-hidden="true" />. The one you keep follows you to your other computers.
        </p>
        <div className="tip-actions">
          <button type="button" className="btn small primary" onClick={() => answerLookQuestion('account')}>
            Use my account's
          </button>
          <button type="button" className="btn small ghost" onClick={() => answerLookQuestion('browser')}>
            Keep this browser's
          </button>
        </div>
      </div>
    </aside>
  );
}
