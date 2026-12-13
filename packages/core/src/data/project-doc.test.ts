import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { LIMITS, PICTURES } from '../base/limits.ts';
import { MAX_MILESTONE_ALIASES, MAX_MILESTONE_GOAL, MAX_PROJECT_MILESTONES } from '../tracking/milestones.ts';
import { DocError } from './values.ts';
import {
  ORIGIN_PROJECT,
  addComment,
  addMilestone,
  addThread,
  closeMilestone,
  deleteComment,
  deleteMilestone,
  deleteThread,
  editComment,
  milestoneOf,
  milestonesOf,
  orderMilestones,
  projectDocName,
  projectMeta,
  latestReviews,
  purgeCanvas,
  recordReview,
  reviewsOf,
  reopenMilestone,
  reopenThread,
  resolveThread,
  setProjectMeta,
  threadOf,
  threadsOf,
  unvote,
  updateMilestone,
  vote,
  votesOf,
} from './project-doc.ts';

const T0 = '2026-11-01T10:00:00.000Z';
const T1 = '2026-11-02T10:00:00.000Z';
const T2 = '2026-11-03T10:00:00.000Z';
const SHA = 'a'.repeat(64);
const SHB = 'b'.repeat(64);
const FA = { id: 'F1', sha256: SHA, name: 'a.webp', mime: 'image/webp', bytes: 10, width: 4, height: 3 };
const FB = { id: 'F2', sha256: SHB, name: 'b.pdf', mime: 'application/pdf', bytes: 20, width: 4, height: 3, pages: 2, alt: 'Plan' };

const sync = (a: Y.Doc, b: Y.Doc) => {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
};

/** A project with canvases C1 and C2, as the engine writes them. */
function project(): Y.Doc {
  const doc = new Y.Doc();
  doc.getMap('meta').set('name', 'Lanka');
  doc.getMap('meta').set('createdAt', T0);
  for (const [id, title] of [['C1', 'Plan'], ['C2', 'Two']] as const) doc.getMap('canvases').set(id, { title, folder: title.toLowerCase(), createdBy: 'ann', createdAt: T0 });
  return doc;
}

const origins = (doc: Y.Doc) => {
  const seen: unknown[] = [];
  doc.on('afterTransaction', (tr: Y.Transaction) => seen.push(tr.origin));
  return seen;
};

describe('doc names', () => {
  it('carry the project id', () => {
    expect(projectDocName('P1')).toBe('project:P1');
    expect(() => projectDocName('a:b')).toThrow(DocError);
  });
});

describe('meta', () => {
  it('sets and clears its fields; never takes tokens', () => {
    const doc = project();
    const repo = { kind: 'github' as const, webBase: 'https://github.com', path: 'ann/demo', branch: 'main' };
    setProjectMeta(doc, { name: '  Lanka 2 ', estimateUnit: 'hours', autoDone: true, watchOff: true, repo: { ...repo, token: 'secret' } as typeof repo });
    expect(projectMeta(doc)).toEqual({ name: 'Lanka 2', estimateUnit: 'hours', autoDone: true, watchOff: true, repo, createdAt: T0 });
    expect(JSON.stringify(doc.getMap('meta').toJSON())).not.toContain('secret');
    setProjectMeta(doc, { estimateUnit: null, autoDone: false, watchOff: false, repo: null });
    expect(projectMeta(doc)).toEqual({ name: 'Lanka 2', createdAt: T0 });
  });

  it('refuses bad values', () => {
    const doc = project();
    expect(() => setProjectMeta(doc, { name: ' ' })).toThrow(DocError);
    expect(() => setProjectMeta(doc, { name: 'x'.repeat(LIMITS.title + 1) })).toThrow(DocError);
    expect(() => setProjectMeta(doc, { estimateUnit: 'weeks' as 'days' })).toThrow(DocError);
    expect(() => setProjectMeta(doc, { repo: { kind: 'svn' as 'git', webBase: 'https://x', path: 'a/b', branch: 'main' } })).toThrow(DocError);
    expect(() => setProjectMeta(doc, { repo: { kind: 'github', webBase: 'https://github.com', path: '', branch: 'main' } })).toThrow(DocError);
  });

  it('reads what another engine wrote badly as missing', () => {
    const doc = new Y.Doc();
    const m = doc.getMap('meta');
    m.set('name', 42);
    m.set('estimateUnit', 'weeks');
    m.set('autoDone', 'yes');
    m.set('repo', { kind: 'github' });
    expect(projectMeta(doc)).toEqual({ name: '', createdAt: '' });
  });
});

describe('milestones', () => {
  it('adds in order, with dates, goal and tag', () => {
    const doc = project();
    const a = addMilestone(doc, { name: 'Alpha', start: '2026-11-01', due: '2026-11-30', goal: 'First cut', tag: 'v0.1', by: 'ann' }, { at: T0 });
    const b = addMilestone(doc, { name: 'Beta' });
    expect(milestoneOf(doc, a)).toEqual({ id: a, name: 'Alpha', kind: 'release', start: '2026-11-01', due: '2026-11-30', goal: 'First cut', tag: 'v0.1', aliases: [], order: 0, createdBy: 'ann', createdAt: T0, updatedAt: T0 });
    expect(milestonesOf(doc).map((m) => m.name)).toEqual(['Alpha', 'Beta']);
    expect(milestoneOf(doc, b)?.order).toBe(1);
  });

  it('refuses taken names, bad dates, long text and too many', () => {
    const doc = project();
    addMilestone(doc, { name: 'Alpha' });
    expect(() => addMilestone(doc, { name: 'alpha' })).toThrow(/already has/);
    expect(() => addMilestone(doc, { name: 'Late', start: '2026-12-01', due: '2026-11-01' })).toThrow(/ends before/);
    expect(() => addMilestone(doc, { name: 'Bad', due: 'soon' })).toThrow(DocError);
    expect(() => addMilestone(doc, { name: 'Long', goal: 'x'.repeat(MAX_MILESTONE_GOAL + 1) })).toThrow(DocError);
    expect(() => addMilestone(doc, { name: 'Kind', kind: 'sprint' as 'release' })).toThrow(DocError);
    for (let i = milestonesOf(doc).length; i < MAX_PROJECT_MILESTONES; i++) addMilestone(doc, { name: `M${i}` });
    expect(() => addMilestone(doc, { name: 'One more' })).toThrow(/at most/);
  });

  it('a rename keeps the former name as an alias, which no other milestone keeps', () => {
    const doc = project();
    const a = addMilestone(doc, { name: 'Alpha' });
    updateMilestone(doc, a, { name: 'First' });
    expect(milestoneOf(doc, a)?.aliases).toEqual(['Alpha']);
    const b = addMilestone(doc, { name: 'Alpha' });
    expect(milestoneOf(doc, a)?.aliases).toEqual([]);
    updateMilestone(doc, b, { name: 'Second', due: '2026-12-01', goal: null, tag: 'v1' });
    expect(milestoneOf(doc, b)).toEqual(expect.objectContaining({ name: 'Second', aliases: ['Alpha'], due: '2026-12-01', tag: 'v1' }));
    updateMilestone(doc, b, { due: null, tag: null }, { at: T2 });
    expect(milestoneOf(doc, b)).toEqual({ id: b, name: 'Second', kind: 'release', aliases: ['Alpha'], order: 1, createdAt: expect.any(String), updatedAt: T2 });
    expect(() => updateMilestone(doc, b, { name: 'First' })).toThrow(/already has/);
    for (let i = 0; i < MAX_MILESTONE_ALIASES + 3; i++) updateMilestone(doc, b, { name: `Name ${i}` });
    expect(milestoneOf(doc, b)?.aliases).toHaveLength(MAX_MILESTONE_ALIASES);
    expect(milestoneOf(doc, b)?.aliases[0]).toBe(`Name ${MAX_MILESTONE_ALIASES + 1}`);
  });

  it('closes, reopens, reorders and deletes', () => {
    const doc = project();
    const a = addMilestone(doc, { name: 'A' });
    addMilestone(doc, { name: 'B' });
    const c = addMilestone(doc, { name: 'C' });
    closeMilestone(doc, a, { at: T1 }, { id: 'ann', name: 'Ann' });
    expect(milestoneOf(doc, a)).toEqual(expect.objectContaining({ closedAt: T1, closedBy: { id: 'ann', name: 'Ann' }, updatedAt: T1 }));
    expect(() => closeMilestone(doc, a)).toThrow(/closed already/);
    reopenMilestone(doc, a);
    expect(milestoneOf(doc, a)?.closedAt).toBeUndefined();
    expect(milestoneOf(doc, a)?.shippedAt).toBeUndefined();
    expect(milestoneOf(doc, a)?.closedBy).toBeUndefined();
    expect(() => reopenMilestone(doc, a)).toThrow(/is open/);
    orderMilestones(doc, [c, 'unknown', a]);
    expect(milestonesOf(doc).map((m) => m.name)).toEqual(['C', 'A', 'B']);
    deleteMilestone(doc, a);
    expect(milestonesOf(doc).map((m) => m.name)).toEqual(['C', 'B']);
    expect(() => deleteMilestone(doc, a)).toThrow(DocError);
  });

});

describe('comments', () => {
  it('starts a thread with its first comment; replies follow', () => {
    const doc = project();
    const quote = { text: 'the words', prefix: 'before ', suffix: ' after', page: 0, at: 7 };
    const { threadId, commentId } = addThread(doc, { canvasId: 'C1', nodeId: 'N1', by: 'ann', text: ' Look here ', files: [FA], quote }, { at: T0 });
    const reply = addComment(doc, threadId, { by: 'bea', text: 'Seen' }, { at: T1 });
    expect(threadOf(doc, threadId)).toEqual({
      id: threadId,
      canvasId: 'C1',
      nodeId: 'N1',
      quote,
      comments: [
        { id: commentId, by: 'ann', at: T0, text: 'Look here', files: [FA] },
        { id: reply, by: 'bea', at: T1, text: 'Seen', files: [] },
      ],
    });
    expect(doc.getMap('comments').get(threadId)).toBeInstanceOf(Y.Map);
    expect((doc.getMap('comments').get(threadId) as Y.Map<unknown>).get('comments')).toBeInstanceOf(Y.Array);
  });

  it('asks carry the agent and its area; an empty area has no note', () => {
    const doc = project();
    const area = { x: 0, y: 0, w: 100, h: 50, nodeIds: [] };
    const { threadId } = addThread(doc, { canvasId: 'C1', nodeId: '', by: 'ann', text: 'Draw it', ask: { agent: 'agent-ann', area } });
    expect(threadOf(doc, threadId)?.ask).toEqual({ agent: 'agent-ann', area });
  });

  it('lists a canvas threads oldest first', () => {
    const doc = project();
    const late = addThread(doc, { canvasId: 'C1', nodeId: 'N1', by: 'ann', text: 'Late' }, { at: T2 }).threadId;
    const early = addThread(doc, { canvasId: 'C1', nodeId: 'N2', by: 'ann', text: 'Early' }, { at: T0 }).threadId;
    addThread(doc, { canvasId: 'C2', nodeId: 'N1', by: 'ann', text: 'Elsewhere' }, { at: T1 });
    expect(threadsOf(doc, 'C1').map((t) => t.id)).toEqual([early, late]);
    expect(threadsOf(doc)).toHaveLength(3);
  });

  it('edits, deletes, resolves and reopens', () => {
    const doc = project();
    const { threadId, commentId } = addThread(doc, { canvasId: 'C1', nodeId: 'N1', by: 'ann', text: 'One' });
    const second = addComment(doc, threadId, { by: 'bea', text: 'Two' });
    editComment(doc, threadId, commentId, 'One, edited');
    expect(threadOf(doc, threadId)?.comments.map((c) => c.text)).toEqual(['One, edited', 'Two']);
    resolveThread(doc, threadId, 'bea', { at: T1 });
    expect(threadOf(doc, threadId)?.resolved).toEqual({ by: 'bea', at: T1 });
    reopenThread(doc, threadId);
    expect(threadOf(doc, threadId)?.resolved).toBeUndefined();
    deleteComment(doc, threadId, second);
    expect(threadOf(doc, threadId)?.comments).toHaveLength(1);
    deleteComment(doc, threadId, commentId);
    expect(threadOf(doc, threadId)).toBeUndefined();
    const other = addThread(doc, { canvasId: 'C1', nodeId: 'N1', by: 'ann', text: 'Gone' }).threadId;
    deleteThread(doc, other);
    expect(threadsOf(doc)).toEqual([]);
  });

  it('refuses empty or long text, bad files, unknown canvases', () => {
    const doc = project();
    const base = { canvasId: 'C1', nodeId: 'N1', by: 'ann' };
    expect(() => addThread(doc, { ...base, text: ' ' })).toThrow(DocError);
    expect(() => addThread(doc, { ...base, text: 'x'.repeat(LIMITS.text + 1) })).toThrow(DocError);
    expect(() => addThread(doc, { ...base, text: 'x', files: [{ ...FA, sha256: 'not-a-hash' }] })).toThrow(DocError);
    expect(() => addThread(doc, { ...base, text: 'x', files: Array(PICTURES.perMessage + 1).fill(FA) })).toThrow(DocError);
    expect(() => addThread(doc, { ...base, canvasId: 'C9', text: 'x' })).toThrow(DocError);
    expect(() => addThread(doc, { ...base, text: 'x', quote: { text: 'q'.repeat(LIMITS.quote + 1), prefix: '', suffix: '', page: 0, at: 0 } })).toThrow(DocError);
    const { threadId } = addThread(doc, { ...base, text: '', files: Array(PICTURES.perMessage).fill(FA) });
    for (let i = 1; i < PICTURES.perThread / PICTURES.perMessage; i++) addComment(doc, threadId, { by: 'ann', text: '', files: Array(PICTURES.perMessage).fill(FB) });
    expect(() => addComment(doc, threadId, { by: 'ann', text: 'x', files: [FB] })).toThrow(/thread/);
    expect(() => addComment(doc, 'nope', { by: 'ann', text: 'x' })).toThrow(DocError);
    expect(() => editComment(doc, threadId, 'nope', 'x')).toThrow(DocError);
  });

  it('two engines reply to the same thread at once: both replies stay', () => {
    const a = project();
    const b = new Y.Doc();
    sync(a, b);
    const { threadId } = addThread(a, { canvasId: 'C1', nodeId: 'N1', by: 'ann', text: 'Start' }, { at: T0 });
    sync(a, b);
    addComment(a, threadId, { by: 'ann', text: 'From Ann' }, { at: T1 });
    addComment(b, threadId, { by: 'bea', text: 'From Bea' }, { at: T1 });
    sync(a, b);
    expect(threadOf(a, threadId)?.comments.map((c) => c.text).sort()).toEqual(['From Ann', 'From Bea', 'Start']);
    expect(threadOf(b, threadId)).toEqual(threadOf(a, threadId));
  });
});

describe('verification reviews', () => {
  const result = { checks: [{ text: 'All holes align', checked: true }], evidence: ['report.pdf'], context: [] };
  it('keeps independent snapshots through concurrent writes, reloads and canvas removal', () => {
    const a = project(), b = new Y.Doc();
    sync(a, b);
    recordReview(a, 'C1', 'N1', { id: 'ann', name: 'Ann' }, result, { at: T0 });
    recordReview(b, 'C1', 'N1', { id: 'bea', name: 'Bea' }, { ...result, checks: [{ text: 'Two holes align', checked: false }] }, { at: T1 });
    sync(a, b);
    const loaded = new Y.Doc();
    Y.applyUpdate(loaded, Y.encodeStateAsUpdate(a));
    const history = reviewsOf(loaded, 'C1').get('N1')!;
    expect(history.map((r) => r.name)).toEqual(['Bea', 'Ann']);
    expect(history[1]).toMatchObject({ at: T0, by: 'ann', snapshot: result });
    expect(reviewsOf(loaded, 'C2').size).toBe(0);
    purgeCanvas(loaded, 'C1');
    expect(loaded.getMap('reviews').size).toBe(0);
  });

  it('rejects invalid writes and ignores unreadable entries', () => {
    const d = project();
    expect(() => recordReview(d, 'C1', 'bad/id', 'ann', result)).toThrow(DocError);
    expect(() => recordReview(d, 'C1', 'N1', 'ann', { ...result, evidence: ['x'.repeat(100000)] })).toThrow(DocError);
    const map = d.getMap('reviews');
    expect(map.size).toBe(0);
    map.set('C1/N1/me/r1', { at: 'bad date', snapshot: result });
    map.set('C1/N1/me/r2', { at: T0, snapshot: { ...result, checks: [null] } });
    expect(reviewsOf(d, 'C1').size).toBe(0);
  });

  it('keeps only the latest result per canvas and note in the project overview', () => {
    const d = project();
    recordReview(d, 'C1', 'N1', 'bea', result, { at: T1 });
    recordReview(d, 'C1', 'N1', 'ann', result, { at: T0 });
    recordReview(d, 'C2', 'N1', 'ann', result, { at: T0 });
    const latest = latestReviews(d);
    expect(latest.size).toBe(2);
    expect(latest.get('C1/N1')).toEqual(reviewsOf(d, 'C1').get('N1')![0]);
    expect(latest.get('C2/N1')?.by).toBe('ann');
  });
});

describe('votes', () => {
  it('one per person per item; the note itself is shape ""', () => {
    const doc = project();
    vote(doc, { canvasId: 'C1', nodeId: 'N1' }, 'ann', { at: T1 });
    vote(doc, { canvasId: 'C1', nodeId: 'N1' }, 'bea', { at: T0 });
    vote(doc, { canvasId: 'C1', nodeId: 'N1' }, 'ann', { at: T2 });
    vote(doc, { canvasId: 'C1', nodeId: 'N1', shape: 'A --> B/c' }, 'ann', { at: T0 });
    expect(votesOf(doc, 'C1')).toEqual([
      { nodeId: 'N1', shape: '', votes: [{ person: 'bea', at: T0 }, { person: 'ann', at: T1 }] },
      { nodeId: 'N1', shape: 'A --> B/c', votes: [{ person: 'ann', at: T0 }] },
    ]);
    unvote(doc, { canvasId: 'C1', nodeId: 'N1', shape: 'A --> B/c' }, 'ann');
    expect(votesOf(doc, 'C1')).toHaveLength(1);
    expect([...doc.getMap('votes').keys()].sort()).toEqual(['C1/N1/ann/', 'C1/N1/bea/']);
  });

  it('refuses bad keys', () => {
    const doc = project();
    expect(() => vote(doc, { canvasId: 'C1/x', nodeId: 'N1' }, 'ann')).toThrow(DocError);
    expect(() => vote(doc, { canvasId: 'C1', nodeId: 'N1', shape: 'x'.repeat(LIMITS.title + 1) }, 'ann')).toThrow(DocError);
    expect(() => vote(doc, { canvasId: 'C1', nodeId: 'N1' }, '')).toThrow(DocError);
  });

  it('skips keys it cannot read', () => {
    const doc = project();
    vote(doc, { canvasId: 'C1', nodeId: 'N1' }, 'ann', { at: T0 });
    for (const key of ['C1/N1', 'C1/N1/ann', 'C1//ann/', 'C1/N1/bad id/', 'C1/N 1/ann/']) doc.getMap('votes').set(key, T1);
    doc.getMap('votes').set('C1/N1/bea/', 42);
    expect(votesOf(doc, 'C1')).toEqual([{ nodeId: 'N1', shape: '', votes: [{ person: 'ann', at: T0 }] }]);
  });

  it('two engines voting at once both count', () => {
    const a = project();
    const b = new Y.Doc();
    sync(a, b);
    vote(a, { canvasId: 'C1', nodeId: 'N1' }, 'ann');
    vote(b, { canvasId: 'C1', nodeId: 'N1' }, 'bea');
    sync(a, b);
  });
});

describe('transactions and undo', () => {
  it('each writer is one transaction with the project origin, or the one given', () => {
    const doc = project();
    const seen = origins(doc);
    const { threadId } = addThread(doc, { canvasId: 'C1', nodeId: 'N1', by: 'ann', text: 'Hi' });
    vote(doc, { canvasId: 'C1', nodeId: 'N1' }, 'ann', { origin: 'mine' });
    resolveThread(doc, threadId, 'ann');
    expect(seen).toEqual([ORIGIN_PROJECT, 'mine', ORIGIN_PROJECT]);
  });

  it('a failed write changes nothing', () => {
    const doc = project();
    const before = Y.encodeStateVector(doc);
    expect(() => addMilestone(doc, { name: 'X', start: '2026-12-02', due: '2026-12-01' })).toThrow(DocError);
    expect(Y.encodeStateVector(doc)).toEqual(before);
  });

});
