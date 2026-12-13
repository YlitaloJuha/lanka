// The launch screens' card (the first start, Join): one small card in the middle, the Lanka mark, a heading, one line.

import type { ReactNode } from 'react';
import { Logo } from './Logo.tsx';

export function LaunchCard({ title, help, level = 1, children }: { title: ReactNode; help?: ReactNode; level?: 1 | 2; children?: ReactNode }) {
  const H = level === 1 ? 'h1' : 'h2';
  return (
    <div className="launch-card">
      <header className="launch-head">
        <Logo size={36} />
        <H>{title}</H>
        {help && <p>{help}</p>}
      </header>
      {children}
    </div>
  );
}
