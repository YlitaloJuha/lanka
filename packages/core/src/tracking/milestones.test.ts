import { describe, expect, it } from 'vitest';
import { applyDiagramEdit } from '../diagrams/diagram.ts';
import { findDiagramBlocks } from '../syntax/shorthand.ts';
import { decodeManifest, trackMilestone, trackMilestones, type FolderDoc } from '../canvases/format.ts';
import { itemsOf } from './track.ts';
import { parseTrackLine, patchTrackLine, trackLineText } from '../diagrams/track-lines.ts';
import {
  daysBetween,
  daysLeft,
  daysLeftText,
  findMilestone,
  itemMilestones,
  milestoneDatesProblem,
  milestoneLabel,
  milestoneProgress,
  milestoneState,
  nextMilestone,
  type MilestoneDef,
} from './milestones.ts';

const fence = (code: string) => '```mermaid\n' + code + '\n```';
const doc = (blocks: Record<string, unknown>[], bodies: Record<string, string>): FolderDoc => ({ manifest: decodeManifest({ title: 'T', blocks }), bodies });

describe('an item’s milestones as facts', () => {
  it('clean names: no commas, spaces collapsed, 60 characters at most, unique in any case', () => {
    expect(trackMilestone('  Sprint,  14 ')).toBe('Sprint 14');
    expect(trackMilestone('')).toBeUndefined();
    expect(trackMilestone('x'.repeat(60))).toHaveLength(60);
    expect(trackMilestone('x'.repeat(61))).toBeUndefined();
    expect(trackMilestones(['1.2', 'sprint 14', 'Sprint 14', '', 3, 'A', 'B'])).toEqual(['1.2', 'sprint 14', 'A', 'B']);
    expect(trackMilestones([])).toBeUndefined();
  });

  it('read and write as `milestone <name>` parts after the labels', () => {
    const l = parseTrackLine('    %% lanka B: milestone Sprint 14, label api, milestone 1.2, planned, milestone sprint 14')!;
    expect(l).toMatchObject({ id: 'B', state: 'planned', labels: ['api'], milestones: ['Sprint 14', '1.2'], other: [] });
    const out = trackLineText(l, '    ')!;
    expect(out).toBe('    %% lanka B: planned, label api, milestone Sprint 14, milestone 1.2');
    expect(trackLineText(parseTrackLine(out)!, '    ')).toBe(out);
    expect(patchTrackLine(l, { milestones: null })).not.toHaveProperty('milestones');
    expect(patchTrackLine(l, { milestones: ['2.0'] })).toMatchObject({ milestones: ['2.0'], labels: ['api'] });
  });

  it('set a shape through the track edit, and make a note an item from canvas.json', () => {
    const FC = 'flowchart LR\n    A[Search] --> B[Notify]';
    const page = fence(FC);
    const out = applyDiagramEdit(page, findDiagramBlocks(page)[0]!, { op: 'track', shape: 'B', set: { milestones: ['1.2'] } });
    expect(out).toBe(fence(`${FC}\n    %% lanka B: milestone 1.2`));
    const D = doc([{ id: 'N1', type: 'smartNode', milestones: ['Sprint 14', 'sprint 14', '1.2'] }], { N1: 'Checkout', N2: '' });
    expect(itemsOf(D)).toEqual([{ nodeId: 'N1', key: '', label: 'Checkout', milestones: ['Sprint 14', '1.2'], links: [] }]);
  });

  it('read as words: joining and leaving as one change', () => {
  });
});

describe('milestones', () => {
  it('count days and say where they stand', () => {
    expect(daysBetween('2026-10-30', '2026-11-02')).toBe(3);
    expect(milestoneState({ start: '2026-11-02' }, '2026-11-01')).toBe('upcoming');
    expect(milestoneState({ start: '2026-11-02' }, '2026-11-02')).toBe('current');
    expect(milestoneState({}, '2026-11-02')).toBe('current');
    expect(milestoneState({ start: '2026-11-09', closedAt: '2026-11-01T10:00:00Z' }, '2026-11-02')).toBe('closed');
    expect(daysLeft({ due: '2026-11-06' }, '2026-11-02')).toBe(4);
    expect(daysLeft({ due: '2026-11-06', closedAt: 'x' }, '2026-11-02')).toBeUndefined();
    expect([4, 1, 0, -1, -3].map(daysLeftText)).toEqual(['4 days left', '1 day left', 'Ends today', '1 day over', '3 days over']);
  });

  it('check dates: either may be missing, nothing ends before it starts', () => {
    expect(milestoneDatesProblem('release', '2026-11-02', undefined)).toBeUndefined();
    expect(milestoneDatesProblem('release', undefined, '2026-11-20')).toBeUndefined();
    expect(milestoneDatesProblem('release', undefined, undefined)).toBeUndefined();
    expect(milestoneDatesProblem('release', '2026-11-20', '2026-11-02')).toMatch(/ends before it starts/);
    expect(milestoneDatesProblem('release', undefined, 'soon')).toMatch(/YYYY-MM-DD/);
  });

  it('find by name in any case, then by a former name', () => {
    const list = [
      { id: 'a', name: 'Prototype B', aliases: ['Prototype A'] },
      { id: 'b', name: 'prototype a' },
    ];
    expect(findMilestone(list, 'PROTOTYPE A')?.id).toBe('b');
    expect(findMilestone(list.slice(0, 1), 'prototype a')?.id).toBe('a');
    expect(findMilestone(list, 'Prototype Z')).toBeUndefined();
    expect(milestoneLabel({ name: 'Design review' })).toBe('Design review');
  });

  it('take the next open one of the same kind, then an earlier one; order open first', () => {
    const list = [
      { id: 'm1', kind: 'release' as const, closedAt: 'x' },
      { id: 'm2', kind: 'release' as const },
      { id: 'm3', kind: 'release' as const },
    ];
    expect(nextMilestone(list, list[1]!)?.id).toBe('m3');
    expect(nextMilestone(list, list[2]!)?.id).toBe('m2');
    expect(nextMilestone(list.slice(0, 2), list[1]!)).toBeUndefined();
  });

  it('pass a parent’s milestone to children that name none, up the chain', () => {
    const defs: MilestoneDef[] = [
      { id: 'r', name: '1.2', kind: 'release', state: 'current' },
      { id: 't', name: 'Prototype B', kind: 'release', state: 'upcoming' },
    ];
    type I = { key: string; label: string; names?: string[]; parent?: string };
    const items: I[] = [
      { key: 'epic', label: 'Checkout', names: ['1.2'] },
      { key: 'story', label: 'Pay', parent: 'epic', names: ['Prototype B'] },
      { key: 'task', label: 'Card form', parent: 'story' },
      { key: 'loose', label: 'Docs', names: ['Gone'] },
      { key: 'a', label: 'A', parent: 'b' },
      { key: 'b', label: 'B', parent: 'a' },
    ];
    const by = new Map(items.map((i) => [i.key, i]));
    const out = itemMilestones(items, {
      keyOf: (i) => i.key,
      namesOf: (i) => i.names,
      labelOf: (i) => i.label,
      parentOf: (i) => (i.parent ? by.get(i.parent) : undefined),
      resolve: (n) => findMilestone(defs, n),
    });
    expect(out.get('story')).toEqual([{ name: 'Prototype B', id: 't', kind: 'release', state: 'upcoming' }]);
    expect(out.get('task')).toEqual([{ name: 'Prototype B', id: 't', kind: 'release', state: 'upcoming', via: 'Pay' }]);
    expect(out.get('epic')).toEqual([{ name: '1.2', id: 'r', kind: 'release', state: 'current' }]);
    expect(out.get('loose')).toEqual([{ name: 'Gone' }]);
    expect(out.has('a')).toBe(false);
  });

  it('count progress: proposals out, a parent’s estimate only when its children carry none', () => {
    const today = '2026-11-10';
    const p = milestoneProgress(
      [
        { key: 'epic', state: 'in-progress', estimate: 20 },
        { key: 'a', state: 'done', estimate: 3, parentKey: 'epic' },
        { key: 'b', state: 'planned', estimate: 5, parentKey: 'epic', due: '2026-11-01', blocked: true },
        { key: 'c', state: 'planned' },
        { key: 'idea', state: 'not-planned', estimate: 8 },
        { key: 'lone', state: 'done', estimate: 2, parentKey: 'elsewhere' },
      ],
      today,
    );
    expect(p).toEqual({ items: 5, done: 2, inProgress: 1, estimate: 10, estimateDone: 5, unestimated: 1, late: 1, blocked: 1 });
    // A part of the items still knows the parent's children carry its estimate
    const part = milestoneProgress([{ key: 'epic', state: 'in-progress', estimate: 20 }], today, [
      { key: 'epic', state: 'in-progress', estimate: 20 },
      { key: 'a', state: 'done', estimate: 3, parentKey: 'epic' },
    ]);
    expect(part).toMatchObject({ items: 1, estimate: 0, unestimated: 0 });
    // A child without an estimate under a parent that carries one is covered by it
    const story = milestoneProgress(
      [
        { key: 'story', state: 'in-progress', estimate: 5 },
        { key: 'task', state: 'done', parentKey: 'story' },
        { key: 'sub', state: 'planned', parentKey: 'task' },
      ],
      today,
    );
    expect(story).toMatchObject({ items: 3, done: 1, estimate: 5, estimateDone: 0, unestimated: 0 });
  });
});
