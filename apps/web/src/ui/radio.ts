// A radio group's keys, on the group: arrows move and choose, as the role promises; the group is one Tab stop.

import type { KeyboardEvent } from 'react';

export function radioArrows(e: KeyboardEvent<HTMLElement>) {
  const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
  if (!step) return;
  const radios = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
  const next = radios[(radios.indexOf(document.activeElement as HTMLElement) + step + radios.length) % radios.length]!;
  e.preventDefault();
  next.focus();
  next.click();
}
