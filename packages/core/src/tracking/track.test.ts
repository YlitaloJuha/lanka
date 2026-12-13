import { beforeAll, describe, expect, it } from 'vitest';
import { applyDiagramEdit, type DiagramEdit } from '../diagrams/diagram.ts';
import { findDiagramBlocks } from '../syntax/shorthand.ts';
import { decodeManifest, todayIso, type FolderDoc } from '../canvases/format.ts';
import {
  dueShown,
  isLate,
  itemsOf,
  noteMarks,
  ownerOf,
  ownerToken,
  shapeMarks,
  resolvePerson,
  untrackedMarks,
} from './track.ts';
import {
  parseTrackLine,
  patchTrackLine,
  splitTrackLines,
  trackEdit,
  trackFactsOf,
  trackLineText,
  trackShapes,
  withStart,
  type TrackPatch,
} from '../diagrams/track-lines.ts';

const fence = (code: string) => '```mermaid\n' + code + '\n```';
/** Applies an edit and returns the diagram code (without the fence). */
const edit = (code: string, e: DiagramEdit) => {
  const page = fence(code);
  return applyDiagramEdit(page, findDiagramBlocks(page)[0]!, e).split('\n').slice(1, -1).join('\n');
};
const track = (code: string, shape: string, set: TrackPatch) => edit(code, { op: 'track', shape, set });

const ANN = '@[Ann Lee](user:u-ann)';

/** What the later tests stand on: their gate. */
const stands = () => {
  expect(parseTrackLine('%% lanka A: planned')).toMatchObject({ id: 'A', state: 'planned' });
};

describe('the %% lanka line', () => {
  it('reads every part, in any order, keeping what it does not know', () => {
    const l = parseTrackLine(`    %% lanka Notify: due 2026-11-20, in-progress, owner ${ANN}, https://github.com/acme/app/pull/44, blocked, start 2026-11-02`)!;
    expect(l).toEqual({ id: 'Notify', state: 'in-progress', start: '2026-11-02', due: '2026-11-20', owner: ANN, links: ['https://github.com/acme/app/pull/44'], other: ['blocked'] });
  });

  it('keeps commas inside a mention token, and reads emails and names as owners', () => {
    expect(parseTrackLine('%% lanka A: owner @[Lee, Ann](user:u1), done')).toMatchObject({ owner: '@[Lee, Ann](user:u1)', state: 'done' });
    expect(parseTrackLine('%% lanka A: owner ann@example.com')!.owner).toBe('ann@example.com');
    expect(parseTrackLine('%% lanka A: owner Ann   Lee')!.owner).toBe('Ann Lee');
  });

  it('drops facts it cannot read into the unknown parts, and the first state wins', () => {
    const l = parseTrackLine('%% lanka A: planned, done, due 2026-02-30, due soon, javascript:alert(1)')!;
    expect(l.state).toBe('planned');
    expect(l.due).toBeUndefined();
    expect(l.links).toEqual([]);
    expect(l.other).toEqual(['done', 'due 2026-02-30', 'due soon', 'javascript:alert(1)']);
  });

  it('is not a lanka line without the word and a colon', () => {
    expect(parseTrackLine('%% A: done')).toBeUndefined();
    expect(parseTrackLine('%% lanka A done')).toBeUndefined();
    expect(parseTrackLine(`%% lanka ${'x'.repeat(81)}: done`)).toBeUndefined();
  });

  it('writes the parts in a fixed order, and nothing when empty', () => {
    const l = parseTrackLine(`%% lanka B: blocked, https://x.test/1, owner ${ANN}, due 2026-01-02, done, start 2025-12-01`)!;
    expect(trackLineText(l, '  ')).toBe(`  %% lanka B: done, start 2025-12-01, due 2026-01-02, owner ${ANN}, https://x.test/1, blocked`);
    expect(trackLineText({ id: 'B', links: [], other: [] })).toBeUndefined();
  });

  it('patches facts: values set, null clears, bad values are ignored', () => {
    const l = parseTrackLine(`%% lanka A: planned, due 2026-01-02, owner ${ANN}`)!;
    expect(patchTrackLine(l, { state: 'done', due: null })).toMatchObject({ state: 'done', owner: ANN });
    expect(patchTrackLine(l, { due: null }).due).toBeUndefined();
    expect(patchTrackLine(l, { state: 'late' as never, due: '2026-99-01', owner: '  ' })).toMatchObject({ state: 'planned', due: '2026-01-02', owner: ANN });
    expect(patchTrackLine(l, { links: ['https://a.test', 'ftp://b.test'] }).links).toEqual(['https://a.test']);
    expect(patchTrackLine(l, { start: '2025-12-01' }).start).toBe('2025-12-01');
    expect(patchTrackLine({ ...l, start: '2025-12-01' }, { start: null }).start).toBeUndefined();
  });

  it('reads and writes the highlighter: one known colour, not a tracked fact', () => {
    const l = parseTrackLine('%% lanka A: mark Pink, planned, mark green, https://x.test/1')!;
    expect(l.mark).toBe('pink');
    expect(l.other).toEqual(['mark green']);
    expect(trackLineText(parseTrackLine('%% lanka A: mark yellow, planned')!)).toBe('%% lanka A: planned, mark yellow');
    expect(parseTrackLine('%% lanka A: mark purple')).toMatchObject({ other: ['mark purple'] });
    expect(parseTrackLine('%% lanka A: mark purple')!.mark).toBeUndefined();
    expect(patchTrackLine(l, { mark: 'blue' }).mark).toBe('blue');
    expect(patchTrackLine(l, { mark: 'purple' as never }).mark).toBe('pink');
    expect(patchTrackLine(l, { mark: null })).not.toHaveProperty('mark');
    expect(patchTrackLine(l, { state: 'done' }).mark).toBe('pink');
    // Choosing or clearing settles it: no unreadable or second mark stays behind; other unknown parts do
    const odd = parseTrackLine('%% lanka A: mark purple, mark, blocked, mark yellow, mark blue')!;
    expect(trackLineText(patchTrackLine(odd, { mark: 'green' }))).toBe('%% lanka A: mark green, blocked');
    expect(trackLineText(patchTrackLine(odd, { mark: null }))).toBe('%% lanka A: blocked');
    expect(patchTrackLine(odd, { mark: 'nope' as never }).other).toEqual(odd.other);
    expect(patchTrackLine(odd, { state: 'done' }).other).toEqual(odd.other);
    expect(trackFactsOf(parseTrackLine('%% lanka A: mark yellow')!)).toEqual({});
  });

  it('sets a shape’s mark alone; clearing the last part drops the line', () => {
    const body = 'flowchart LR\n  A --> B\n';
    const marked = trackEdit(body, 'A', { mark: 'yellow' });
    expect(marked).toContain('%% lanka A: mark yellow');
    expect(trackEdit(marked, 'A', { state: 'planned' })).toContain('%% lanka A: planned, mark yellow');
    expect(trackEdit(marked, 'A', { mark: null })).not.toContain('%% lanka');
    expect(trackEdit(body, 'Nope', { mark: 'yellow' })).toBe(body);
  });

  it('lists the highlighter on a note’s shapes, across its diagrams, and only on shapes that are there', () => {
    const one = '```mermaid\nflowchart LR\n  A[First] --> B\n  %% lanka A: mark pink\n  %% lanka Z: mark blue\n```';
    const two = '```mermaid\nflowchart LR\n  C --> D\n  %% lanka D: planned, mark green\n```';
    expect(shapeMarks(`${one}\n<!-- page -->\n${two}`)).toEqual([
      { key: '1:A', shape: 'A', label: 'First', mark: 'pink' },
      { key: '2:D', shape: 'D', label: 'D', mark: 'green' },
    ]);
    expect(shapeMarks('No diagram, but a mark word')).toEqual([]);
  });

  it('reads marks in one place: any highlighted words mark the note, and each shape on its own', () => {
    const flow = '```mermaid\nflowchart LR\n  A[First] --> B\n  %% lanka A: mark pink\n  %% lanka A: mark blue\n  %% lanka Z: mark blue\n```';
    expect([...noteMarks(`Only ==two words== of many.\n\n${flow}`)]).toEqual([
      ['', { colours: ['yellow'] }],
      ['1:A', { colours: ['pink'], shape: 'A', label: 'First' }],
    ]);
    expect([...noteMarks('Nothing `==here==` is marked.\n\n```\n==nor here==\n```')]).toEqual([]);
    expect([...noteMarks('Plain, a == b, a==b==c.\n\n```mermaid\nflowchart LR\n  A ==label==> B\n```')]).toEqual([]);
    expect([...noteMarks('`==code==` and ==words==\n\n==more==')]).toEqual([['', { colours: ['yellow'] }]]);
  });

  it('gives items their marks; what is highlighted alone is no item, and only `untrackedMarks` lists it', () => {
    const flow = '```mermaid\nflowchart LR\n  A[First] --> B[Second]\n  %% lanka A: planned, mark pink\n  %% lanka B: mark blue\n  %% lanka Z: planned, mark green\n```';
    const doc = (blocks: Record<string, unknown>[], bodies: Record<string, string>): FolderDoc => ({ manifest: decodeManifest({ id: 'C', title: 'T', blocks }), bodies });
    const both = doc(
      [{ id: 'N1', state: 'planned' }, { id: 'N2' }, { id: 'N3' }, { id: 'N4', type: 'file', state: 'planned', file: { fileName: 'a.pdf' } }],
      { N1: 'Plan\n\nShip ==the beta==', N2: flow, N3: 'Risks: ==legal==' },
    );
    expect(itemsOf(both).map((i) => [i.nodeId, i.key, i.marks])).toEqual([
      ['N1', '', ['yellow']],
      ['N2', '1:A', ['pink']],
      ['N2', '1:Z', undefined],
      ['N4', '', undefined],
    ]);
    expect(untrackedMarks(both)).toEqual([
      { nodeId: 'N2', key: '1:B', label: 'Second', links: [], marks: ['blue'], shape: { diagram: 1, id: 'B', kind: 'flowchart' } },
      { nodeId: 'N3', key: '', label: 'Risks: legal', links: [], marks: ['yellow'] },
    ]);
  });

  it('sets lines aside and puts them back at the end', () => {
    const { code, lines } = splitTrackLines('flowchart LR\n  %% lanka A: done\n  A --> B\n');
    expect(code).toBe('flowchart LR\n  A --> B\n');
    expect(lines).toEqual(['  %% lanka A: done']);
  });
});

describe('trackable shapes', () => {
  beforeAll(stands);

  it('lists the shapes and subgraphs of a flowchart', () => {
    expect(trackShapes('flowchart LR\n  A[One] --> B\n  subgraph G[Group]\n    C\n  end')).toEqual({
      kind: 'flowchart',
      shapes: [
        { id: 'A', label: 'One' },
        { id: 'B', label: 'B' },
        { id: 'C', label: 'C' },
        { id: 'G', label: 'Group' },
      ],
    });
  });

  it('has none for any other Mermaid type: Lanka shows those as code', () => {
    for (const code of ['sequenceDiagram\n  A->>B: Hi', 'pie\n  "A" : 1', 'stateDiagram-v2\n  [*] --> Idle', 'kanban\n  todo[To do]\n    a[A]', 'gantt\n  Build :a1, 2026-10-01, 5d']) expect(trackShapes(code)).toBeUndefined();
  });
});

describe('setting a shape', () => {
  beforeAll(stands);

  const FC = 'flowchart LR\n    A[Search] --> B[Notify]';

  it('adds, updates and removes a line at the end of the diagram', () => {
    const one = track(FC, 'B', { state: 'in-progress', start: '2026-11-02', due: '2026-11-20', owner: ANN });
    expect(one).toBe(`${FC}\n    %% lanka B: in-progress, start 2026-11-02, due 2026-11-20, owner ${ANN}`);
    expect(track(one, 'B', { state: 'done' })).toBe(`${FC}\n    %% lanka B: done, start 2026-11-02, due 2026-11-20, owner ${ANN}`);
    expect(track(one, 'B', { state: null, start: null, due: null, owner: null })).toBe(FC);
  });

  it('starts an item today when it goes in progress without a start, and keeps a start it has', () => {
    const today = todayIso();
    const going = track(FC, 'B', { state: 'in-progress' });
    expect(going).toBe(`${FC}\n    %% lanka B: in-progress, start ${today}`);
    expect(track(`${FC}\n    %% lanka B: planned, start 2026-01-05`, 'B', { state: 'in-progress' })).toBe(`${FC}\n    %% lanka B: in-progress, start 2026-01-05`);
    expect(track(FC, 'B', { state: 'in-progress', start: null })).toBe(`${FC}\n    %% lanka B: in-progress`);
    expect(track(FC, 'B', { state: 'planned' })).toBe(`${FC}\n    %% lanka B: planned`);
    expect(withStart({ state: 'in-progress' }, undefined, '2026-11-02')).toEqual({ state: 'in-progress', start: '2026-11-02' });
    expect(withStart({ state: 'done' }, undefined, '2026-11-02')).toEqual({ state: 'done' });
  });

  it('keeps a hand-written line in place when it updates it, and drops repeats', () => {
    const code = 'flowchart LR\n  %% lanka A: planned\n  A --> B\n  %% lanka A: done';
    expect(track(code, 'A', { state: 'done' })).toBe('flowchart LR\n  A --> B\n  %% lanka A: done');
  });

  it('leaves the text alone for an unknown shape, or another diagram', () => {
    expect(track(FC, 'Z', { state: 'done' })).toBe(FC);
    const SQ = 'sequenceDiagram\n  A->>B: Hi';
    expect(trackEdit(SQ, 'A', { state: 'done' })).toBe(SQ);
  });

  it('turns the shorthand into a Mermaid fence first', () => {
    const page = '{ Search -> Notify }';
    const out = applyDiagramEdit(page, findDiagramBlocks(page)[0]!, { op: 'track', shape: 'Notify', set: { state: 'done' } });
    expect(out).toMatch(/^```mermaid\ngraph LR\n[\s\S]*\n%% lanka (\w+): done\n```$/);
    const id = /%% lanka (\w+):/.exec(out)![1]!;
    expect(out).toContain(`${id}["Notify"]`);
  });
});

describe('popover edits keep the lines in step', () => {
  beforeAll(stands);

  it('moves lines to the end and leaves them alone when nothing else changes', () => {
    const code = 'flowchart LR\n    %% lanka A: done\n    A --> B';
    expect(edit(code, { op: 'add', from: 'B' })).toBe('flowchart LR\n    A --> B\n    B --> n1[New]\n    %% lanka A: done');
    expect(edit(code, { op: 'rename', id: 'Z', label: 'x' })).toBe(code);
  });

  it('drops the line of a deleted shape, and lines whose shape was already gone', () => {
    const code = 'flowchart LR\n    A --> B[Notify]\n    %% lanka A: done\n    %% lanka B: planned\n    %% lanka Gone: planned';
    expect(edit(code, { op: 'deleteNode', id: 'A' })).toBe('flowchart LR\n    B[Notify]\n    %% lanka B: planned');
  });

});

describe('people and dates', () => {
  const people = [
    { id: 'u-ann', name: 'Ann Lee', email: 'ann@example.com' },
    { id: 'u-bea', name: 'Bea Berg', email: 'bea@example.com' },
    { id: 'u-bea2', name: 'Bea Berg', email: 'bea2@example.com' },
  ];

  it('writes and reads owner tokens', () => {
    expect(ownerToken({ id: 'u-ann', name: 'Ann [Lee]\n' })).toBe('@[Ann Lee](user:u-ann)');
    expect(ownerToken({ id: 'u1', name: ' ' })).toBe('@[Someone](user:u1)');
    expect(ownerOf(ANN)).toEqual({ id: 'u-ann', name: 'Ann Lee' });
    expect(ownerOf('Ann')).toEqual({ name: 'Ann' });
  });

  it('resolves a token, an email or a name only one person has', () => {
    expect(resolvePerson(ANN, people)?.id).toBe('u-ann');
    expect(resolvePerson('@[Old name](user:u-ann)', people)?.name).toBe('Ann Lee');
    expect(resolvePerson('BEA@example.com', people)?.id).toBe('u-bea');
    expect(resolvePerson('ann lee', people)?.id).toBe('u-ann');
    expect(resolvePerson('Bea Berg', people)).toBeUndefined();
    expect(resolvePerson('@[X](user:nobody)', people)).toBeUndefined();
  });

  it('is late only when due before today while planned or in progress', () => {
    const today = '2026-11-20';
    expect(isLate({ state: 'planned', due: '2026-11-19' }, today)).toBe(true);
    expect(isLate({ state: 'in-progress', due: '2026-11-19' }, today)).toBe(true);
    expect(isLate({ state: 'planned', due: '2026-11-20' }, today)).toBe(false);
    expect(isLate({ state: 'done', due: '2026-01-01' }, today)).toBe(false);
    expect(isLate({ state: 'not-planned', due: '2026-01-01' }, today)).toBe(false);
    expect(isLate({ due: '2026-01-01' }, today)).toBe(false);
    expect(todayIso(new Date(2026, 0, 5))).toBe('2026-01-05');
  });
});

const doc = (blocks: Record<string, unknown>[], bodies: Record<string, string>): FolderDoc => ({ manifest: decodeManifest({ title: 'T', blocks }), bodies });

describe('items of a canvas', () => {
  beforeAll(stands);

  const D = doc(
    [
      { id: 'N1', type: 'smartNode', text: { title: 'Notifications' }, state: 'in-progress', due: '2026-11-20', owner: ANN },
      { id: 'N2', type: 'smartNode' },
      { id: 'F1', type: 'file', owner: 'Bea', file: { fileName: 'plan.pdf' } },
    ],
    {
      N1: 'Push to browsers: https://github.com/acme/app/pull/45.',
      N2: [
        '# Architecture',
        fence('flowchart LR\n  A[Search] --> B[Billing]\n  %% lanka A: done, https://github.com/acme/app/pull/44\n  %% lanka Z: planned\n  %% lanka B: blocked'),
        '<!-- page -->',
        fence('sequenceDiagram\n  A->>B: Hi\n  %% lanka A: done'),
        fence('gantt\n  dateFormat YYYY-MM-DD\n  Build :active, a1, 2026-10-01, 2026-10-09\n  Loose :3d\n  %% lanka a1: owner ' + ANN),
        fence('stateDiagram-v2\n  state Big {\n    X\n  }\n  %% lanka X: done'),
      ].join('\n'),
    },
  );

  it('lists notes with facts, flowchart shapes with lines, and lines with no shape; other diagrams track nothing', () => {
    expect(itemsOf(D)).toEqual([
      { nodeId: 'N1', key: '', label: 'Notifications', state: 'in-progress', due: '2026-11-20', owner: ANN, links: ['https://github.com/acme/app/pull/45'] },
      { nodeId: 'N2', key: '1:A', label: 'Search', state: 'done', links: ['https://github.com/acme/app/pull/44'], shape: { diagram: 1, id: 'A', kind: 'flowchart' } },
      { nodeId: 'N2', key: '1:Z', label: 'Z', state: 'planned', links: [], shape: { diagram: 1, id: 'Z', kind: 'flowchart' }, missing: true },
      { nodeId: 'F1', key: '', label: 'plan.pdf', owner: 'Bea', links: [] },
    ]);
  });

  it('sets a shape straight on a body too', () => {
    expect(trackEdit('flowchart LR\n  A', 'A', { owner: ANN })).toBe(`flowchart LR\n  A\n  %% lanka A: owner ${ANN}`);
  });
});

describe('an old contract part on a shape line', () => {
  beforeAll(stands);

  it('is kept as text, ignored, and alone it tracks nothing', async () => {
    const { itemsOf } = await import('./track.ts');
    const { parseTrackLine, trackLineText, patchTrackLine } = await import('../diagrams/track-lines.ts');
    const line = parseTrackLine('    %% lanka Api: in-progress, contract Orders API, owner Ann')!;
    expect(line).toMatchObject({ id: 'Api', state: 'in-progress', owner: 'Ann', other: ['contract Orders API'] });
    expect(trackLineText(patchTrackLine(line, { owner: null }))).toBe('%% lanka Api: in-progress, contract Orders API');

    const text = '# Map\n```mermaid\nflowchart LR\n  Api[Order API] --> Db\n  %% lanka Api: contract Orders\n```';
    const doc = { manifest: { blocks: [{ id: 'n1', type: 'smartNode', x: 0, y: 0, w: 300 }] }, bodies: { n1: text } } as unknown as Parameters<typeof itemsOf>[0];
    expect(itemsOf(doc)).toEqual([]);
  });
});

describe('priority, estimate, labels, parent and blockers', () => {
  beforeAll(stands);

  const FC = 'flowchart LR\n    A[Search] --> B[Notify]';

  it('read and write as line parts, in a fixed order, keeping the round trip', () => {
    const text = '    %% lanka B: blocked by #A, label api, estimate 3, priority Very High, parent 5C0F7E1A-2B3D, label UI, label api, planned';
    const l = parseTrackLine(text)!;
    expect(l).toMatchObject({ id: 'B', state: 'planned', priority: 'very-high', estimate: 3, labels: ['api', 'UI'], parent: '5C0F7E1A-2B3D', blockedBy: ['#A'], other: [] });
    const out = trackLineText(l, '    ')!;
    expect(out).toBe('    %% lanka B: planned, priority very-high, estimate 3, label api, label UI, parent 5C0F7E1A-2B3D, blocked by #A');
    expect(trackLineText(parseTrackLine(out)!, '    ')).toBe(out);
  });

  it('keep what they cannot read in the unknown parts', () => {
    const l = parseTrackLine('%% lanka B: priority urgent, estimate lots, estimate -2, parent a b, blocked by')!;
    expect(l.priority).toBeUndefined();
    expect(l.estimate).toBeUndefined();
    expect(l.other).toEqual(['priority urgent', 'estimate lots', 'estimate -2', 'parent a b', 'blocked by']);
  });

  it('patch on a line: whole lists, null clears', () => {
    const l = parseTrackLine('%% lanka B: label api, blocked by #A')!;
    expect(patchTrackLine(l, { labels: ['ui', 'UI', 'x, y'], priority: 'low', estimate: 0.5 })).toMatchObject({ labels: ['ui', 'x y'], priority: 'low', estimate: 0.5, blockedBy: ['#A'] });
    expect(patchTrackLine(l, { labels: null, blockedBy: [] })).not.toHaveProperty('labels');
    expect(patchTrackLine(l, { blockedBy: [] })).not.toHaveProperty('blockedBy');
    expect(patchTrackLine(l, { parent: 'not a ref', estimate: -1, priority: 'urgent' as never })).not.toHaveProperty('parent');
  });

  it('set a shape through the track edit', () => {
    expect(track(FC, 'B', { priority: 'high', estimate: 5, labels: ['api'], parent: 'N9', blockedBy: ['#A'] })).toBe(`${FC}\n    %% lanka B: priority high, estimate 5, label api, parent N9, blocked by #A`);
  });

  it('make a note an item and read forgivingly from canvas.json', () => {
    const D = doc([{ id: 'N1', type: 'smartNode', priority: 'High', estimate: '3', labels: 'api, ui, API', parent: 'N0', blockedBy: ['#a', 'bad ref', '#a'] }], { N1: 'Epic child' });
    expect(itemsOf(D)).toEqual([{ nodeId: 'N1', key: '', label: 'Epic child', priority: 'high', estimate: 3, labels: ['api', 'ui'], parent: 'N0', blockedBy: ['#a'], links: [] }]);
    expect(itemsOf(doc([{ id: 'N1', type: 'smartNode', labels: [], estimate: 'x' }], { N1: 'Plain' }))).toEqual([]);
  });

});


describe('due dates tucked away', () => {
  const today = '2026-11-30';
  it('shows a due date only when it is near or past and the item is open', () => {
    expect(dueShown({}, today)).toBe(false);
    expect(dueShown({ due: '2026-12-25', state: 'planned' }, today)).toBe(false);
    expect(dueShown({ due: '2026-12-03', state: 'planned' }, today)).toBe(true);
    expect(dueShown({ due: '2026-12-04', state: 'planned' }, today)).toBe(false);
    expect(dueShown({ due: '2026-11-20', state: 'in-progress' }, today)).toBe(true);
    expect(dueShown({ due: '2026-11-30' }, today)).toBe(true);
    expect(dueShown({ due: '2026-11-20', state: 'done' }, today)).toBe(false);
  });
});
