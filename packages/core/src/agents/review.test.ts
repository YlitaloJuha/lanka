import { expect, it } from 'vitest';
import { compareEdit } from './review.ts';

it('compares edited lines, rendered diagrams and relationships without losing dates', () => {
  const snapshot = (w: number, ref: string) => ({
    block: { due: '2027-01-0' + w, blockedBy: [ref] },
    text: 'Warn ' + w + ' hours ahead\n\n```mermaid\nflowchart LR\nA --> ' + ref + '\n```',
  });
  const result = compareEdit({ before: snapshot(3, 'B'), after: snapshot(6, 'C') }, (ref) => ref === 'C' ? 'Push alert' : 'Forecast');
  expect(result.lines.map((l) => l.text)).toContain('Warn 6 hours ahead');
  expect(result.fields).toContainEqual({ name: 'Blocked by', before: 'Forecast', after: 'Push alert' });
  expect(result.fields).toContainEqual({ name: 'Due', before: '2027-01-03', after: '2027-01-06' });
  expect(result.diagrams).toHaveLength(1);
  expect(result.diagrams[0]?.added).toEqual(['C']);
  expect(result.diagrams[0]?.removed).toEqual(['B']);
  expect(result.diagrams[0]?.after).toContain('A --> C');
});

it('shows a diagram task change by shape name and highlights that shape', () => {
  const snapshot = (fact: string) => ({
    block: {}, text: '```mermaid\nflowchart LR\nA[Forecast] --> B[Alert]\n%% lanka B: ' + fact + '\n```',
  });
  const result = compareEdit({ before: snapshot('planned'), after: snapshot('done, blocked by #A') });
  expect(result.fields).toContainEqual({ name: 'Alert · State', before: 'planned', after: 'done' });
  expect(result.fields).toContainEqual({ name: 'Alert · Blocked by', before: '—', after: 'Forecast' });
  expect(result.diagrams[0]?.changed).toEqual(['B']);
});
