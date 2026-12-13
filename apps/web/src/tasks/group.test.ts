import { describe, expect, it } from 'vitest';
import type { TrackedItem } from '@lanka/core';
import { addDays, groupOf, groupTasks, lateCount } from './group.ts';

const item = (label: string, facts: Partial<TrackedItem> = {}): TrackedItem => ({
  canvasId: 'c1',
  canvasTitle: 'Plan',
  project: 'Team',
  nodeId: label,
  key: '',
  ref: label,
  kind: 'note',
  label,
  links: [],
  url: '',
  changedAt: '2026-10-20T08:00:00.000Z',
  ...facts,
});

const today = '2026-10-20';
const now = Date.parse('2026-10-20T12:00:00.000Z');

describe('groupTasks', () => {
  it('groups by due date around today', () => {
    expect(groupOf(item('a', { state: 'planned', due: '2026-10-19' }), today, now)).toBe('late');
    expect(groupOf(item('b', { state: 'in-progress', due: today }), today, now)).toBe('today');
    expect(groupOf(item('c', { state: 'planned', due: '2026-10-21' }), today, now)).toBe('week');
    expect(groupOf(item('d', { state: 'planned', due: '2026-10-27' }), today, now)).toBe('week');
    expect(groupOf(item('e', { state: 'planned', due: '2026-10-28' }), today, now)).toBe('later');
    expect(groupOf(item('f', { state: 'planned' }), today, now)).toBe('none');
  });

  it('counts an owned item without a state as open work', () => {
    expect(groupOf(item('g', { due: '2026-10-01' }), today, now)).toBe('late');
    expect(lateCount([item('g', { due: '2026-10-01' }), item('h', { state: 'done', due: '2026-10-01' }), item('i', { state: 'not-planned', due: '2026-10-01' })], today)).toBe(1);
  });

  it('folds proposals, keeps done items for a week only', () => {
    expect(groupOf(item('p', { state: 'not-planned', due: '2026-10-01' }), today, now)).toBe('proposals');
    expect(groupOf(item('d1', { state: 'done', changedAt: '2026-10-14T13:00:00.000Z' }), today, now)).toBe('done');
    expect(groupOf(item('d2', { state: 'done', changedAt: '2026-10-13T11:00:00.000Z' }), today, now)).toBeUndefined();
  });

  it('crosses month and year ends', () => {
    expect(addDays('2026-12-28', 7)).toBe('2027-01-04');
    expect(addDays('2026-02-27', 2)).toBe('2026-03-01');
    expect(groupOf(item('y', { state: 'planned', due: '2027-01-02' }), '2026-12-31', now)).toBe('week');
  });

  it('orders groups, then by due date, in progress first', () => {
    const groups = groupTasks(
      [
        item('later', { state: 'planned', due: '2026-12-01' }),
        item('b', { state: 'planned', due: today }),
        item('a', { state: 'in-progress', due: today }),
        item('old', { state: 'planned', due: '2026-10-02' }),
        item('nodate', { state: 'planned' }),
      ],
      today,
      now,
    );
    expect(groups.map((g) => g.group)).toEqual(['late', 'today', 'later', 'none']);
    expect(groups[1]!.items.map((i) => i.label)).toEqual(['a', 'b']);
  });

  it('puts blocked items last in their group, and the highest priority first on the same day', () => {
    const groups = groupTasks(
      [
        item('blocked', { state: 'planned', blocked: true, priority: 'very-high' }),
        item('low', { state: 'planned', priority: 'low' }),
        item('high', { state: 'planned', priority: 'high' }),
        item('none', { state: 'planned' }),
      ],
      today,
      now,
    );
    expect(groups[0]!.items.map((i) => i.label)).toEqual(['high', 'low', 'none', 'blocked']);
  });
});
