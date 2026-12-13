// The highlighter on arrows: how a `%% lanka arrow` line stays on its arrow.

import { beforeAll, describe, expect, it } from 'vitest';
import { applyDiagramEdit, diagramModel, type DiagramEdit } from './diagram.ts';
import { findDiagramBlocks } from '../syntax/shorthand.ts';
import { itemsOf, shapeMarks } from '../tracking/track.ts';
import {
  arrowLineText,
  arrowMarks,
  findArrow,
  isTrackLine,
  parseArrowLine,
  parseTrackLine,
  splitTrackLines,
  trackLinesOf,
  withoutMarks,
} from './track-lines.ts';
import { decodeManifest, type FolderDoc } from '../canvases/format.ts';

const fence = (code: string) => '```mermaid\n' + code + '\n```';
const edit = (code: string, e: DiagramEdit) => {
  const page = fence(code);
  return applyDiagramEdit(page, findDiagramBlocks(page)[0]!, e).split('\n').slice(1, -1).join('\n');
};
const model = (code: string) => diagramModel({ kind: 'mermaid', start: 0, end: 0, body: code })!;
/** Each arrow with the mark it shows. */
const marks = (code: string) => model(code).edges.map((e) => `${e.from}>${e.to}${e.label ? `|${e.label}` : ''}${e.mark ? `=${e.mark}` : ''}`);
const lineOf = (code: string) => splitTrackLines(code).lines;

const CHAIN = 'flowchart LR\n  A[One] --> B[Two]\n  B --> C[Three]\n  B --> D[Four]';
const onBC = edit(CHAIN, { op: 'arrowLine', edge: 1, set: { mark: 'pink' } });
const YES_NO = 'flowchart LR\n  A -->|yes| B\n  A -->|no| B';
const TWINS = 'flowchart LR\n  A --> B\n  A --> B\n  B --> C';

/** What the later tests stand on: their gate. */
const stands = () => {
  expect(lineOf(onBC)).toHaveLength(1);
};

describe('an arrow line', () => {
  it('reads and writes the anchor and its parts', () => {
    const line = parseArrowLine('    %% lanka arrow Pay -> Bank |no: retry| #2: mark Pink, later, mark blue')!;
    expect(line).toEqual({ from: 'Pay', to: 'Bank', label: 'no: retry', nth: 2, mark: 'pink', other: ['later', 'mark blue'] });
    expect(arrowLineText(line, '  ')).toBe('  %% lanka arrow Pay -> Bank |no: retry| #2: mark pink, later, mark blue');
    expect(parseArrowLine('%% lanka arrow A->B: mark blue')).toEqual({ from: 'A', to: 'B', nth: 1, mark: 'blue', other: [] });
    expect(parseArrowLine('%% lanka arrow A -> B: mark purple')).toEqual({ from: 'A', to: 'B', nth: 1, other: ['mark purple'] });
    expect(arrowLineText({ from: 'A', to: 'B', nth: 1, other: [] })).toBeUndefined();
  });

  it("is set aside like a shape's line, and is no shape's line", () => {
    const text = '  %% lanka arrow A -> B: mark pink';
    expect(isTrackLine(text)).toBe(true);
    expect(parseTrackLine(text)).toBeUndefined();
    expect(trackLinesOf(`flowchart LR\n  A --> B\n${text}`)).toEqual([]);
    expect(splitTrackLines(`flowchart LR\n  A --> B\n${text}`)).toEqual({ code: 'flowchart LR\n  A --> B', lines: [text] });
  });

  it('leaves a shape called arrow alone', () => {
    expect(parseArrowLine('%% lanka arrow: mark pink')).toBeUndefined();
    expect(parseTrackLine('%% lanka arrow: mark pink')).toMatchObject({ id: 'arrow', mark: 'pink' });
  });

  it('refuses ids Lanka could never read and text that is no anchor', () => {
    expect(parseArrowLine(`%% lanka arrow ${'x'.repeat(81)} -> B: mark pink`)).toBeUndefined();
    expect(parseArrowLine('%% lanka arrow A: mark pink')).toBeUndefined();
    expect(parseArrowLine('%% lanka arrow a-b -> c: mark pink')).toBeUndefined();
  });
});

describe('marking an arrow', () => {
  beforeAll(stands);

  it('writes one line at the end of the diagram, replaces the colour and clears it', () => {
    expect(onBC).toBe(`${CHAIN}\n  %% lanka arrow B -> C: mark pink`);
    expect(marks(onBC)).toEqual(['A>B', 'B>C=pink', 'B>D']);
    const blue = edit(onBC, { op: 'arrowLine', edge: 1, set: { mark: 'blue' } });
    expect(blue).toBe(`${CHAIN}\n  %% lanka arrow B -> C: mark blue`);
    expect(edit(blue, { op: 'arrowLine', edge: 1, set: { mark: null } })).toBe(CHAIN);
  });

  it('keeps parts Lanka does not know, but settles any mark part', () => {
    const odd = `${CHAIN}\n  %% lanka arrow B -> C: later, mark purple`;
    expect(edit(odd, { op: 'arrowLine', edge: 1, set: { mark: 'green' } })).toBe(`${CHAIN}\n  %% lanka arrow B -> C: mark green, later`);
    expect(edit(odd, { op: 'arrowLine', edge: 1, set: { mark: null } })).toBe(`${CHAIN}\n  %% lanka arrow B -> C: later`);
  });

  it('ignores a colour that is none, and an arrow that is not there', () => {
    expect(edit(CHAIN, { op: 'arrowLine', edge: 1, set: { mark: 'purple' as never } })).toBe(CHAIN);
    expect(edit(CHAIN, { op: 'arrowLine', edge: 9, set: { mark: 'pink' } })).toBe(CHAIN);
  });

  it('writes the label when the arrow has one', () => {
    expect(lineOf(edit(YES_NO, { op: 'arrowLine', edge: 1, set: { mark: 'pink' } }))).toEqual(['  %% lanka arrow A -> B |no|: mark pink']);
  });

  it("is on a quoted label's words", () => {
    const code = 'flowchart LR\n  A -->|"so far: fine"| B';
    const marked = edit(code, { op: 'arrowLine', edge: 0, set: { mark: 'blue' } });
    expect(lineOf(marked)).toEqual(['  %% lanka arrow A -> B |so far: fine|: mark blue']);
    expect(marks(marked)).toEqual(['A>B|so far: fine=blue']);
  });

  it('stands next to shape lines without touching them', () => {
    const tracked = `${onBC}\n  %% lanka A: planned, mark blue`;
    const set = edit(tracked, { op: 'track', shape: 'A', set: { state: 'done' } });
    expect(lineOf(set)).toEqual(['  %% lanka arrow B -> C: mark pink', '  %% lanka A: done, mark blue']);
    expect(marks(set)).toEqual(['A>B', 'B>C=pink', 'B>D']);
    expect(edit(tracked, { op: 'arrowLine', edge: 2, set: { mark: 'green' } }).includes('%% lanka A: planned, mark blue')).toBe(true);
  });

  it('turns shorthand into the flowchart it renders as', () => {
    const page = '{ Search -> Notify -> Done }';
    const out = applyDiagramEdit(page, findDiagramBlocks(page)[0]!, { op: 'arrowLine', edge: 1, set: { mark: 'yellow' } });
    expect(out.split('\n')[0]).toBe('```mermaid');
    expect(findDiagramBlocks(out)[0]!.kind).toBe('mermaid');
    expect(out).toContain('%% lanka arrow n1 -> n2: mark yellow');
    expect(marks(findDiagramBlocks(out)[0]!.body)).toEqual(['n0>n1', 'n1>n2=yellow']);
    expect(applyDiagramEdit(page, findDiagramBlocks(page)[0]!, { op: 'arrowLine', edge: 1, set: { mark: null } })).toBe(page);
  });
});

describe('the mark stays on its arrow', () => {
  beforeAll(stands);

  it('when other arrows come', () => {
    expect(marks(edit(onBC, { op: 'connect', from: 'A', to: 'D' }))).toEqual(['A>B', 'B>C=pink', 'B>D', 'A>D']);
    expect(marks(edit(onBC, { op: 'add', from: 'A' }))).toEqual(['A>B', 'B>C=pink', 'B>D', 'A>n1']);
    // By hand, above it
    expect(marks(onBC.replace('  A[One]', '  Z --> A[One]\n  A[One]'))).toEqual(['Z>A', 'A>B', 'B>C=pink', 'B>D']);
  });

  it('when other arrows go', () => {
    expect(marks(edit(onBC, { op: 'deleteEdge', edge: 0 }))).toEqual(['B>C=pink', 'B>D']);
    expect(marks(edit(onBC, { op: 'deleteEdge', edge: 2 }))).toEqual(['A>B', 'B>C=pink']);
    expect(marks(edit(onBC, { op: 'deleteNode', id: 'D' }))).toEqual(['A>B', 'B>C=pink']);
  });

  it('when arrows change places, in the text or in a subgraph', () => {
    const swapped = `flowchart LR\n  B --> D[Four]\n  B --> C[Three]\n  A[One] --> B[Two]\n  %% lanka arrow B -> C: mark pink`;
    expect(marks(swapped)).toEqual(['B>D', 'B>C=pink', 'A>B']);
    const grouped = 'flowchart LR\n  subgraph g[Group]\n    B --> C\n  end\n  A --> B\n  %% lanka arrow B -> C: mark pink';
    expect(marks(edit(grouped, { op: 'moveToGroup', id: 'C' }))).toEqual(['A>B', 'B>C=pink']);
  });

  it('when a shape is renamed, reshaped or coloured, or the diagram flips', () => {
    for (const e of [{ op: 'rename', id: 'C', label: 'Paid' }, { op: 'shape', id: 'B', shape: 'diamond' }, { op: 'color', id: 'B', color: 'red' }, { op: 'flip' }] as DiagramEdit[]) {
      const out = edit(onBC, e);
      expect(lineOf(out)).toEqual(['  %% lanka arrow B -> C: mark pink']);
      expect(model(out).edges.find((x) => x.mark)).toMatchObject({ from: 'B', to: 'C' });
    }
  });

  it('when chains and groups are written out', () => {
    const chain = 'flowchart LR\n  A --> B --> C\n  X & Y --> Z\n  %% lanka arrow B -> C: mark pink\n  %% lanka arrow Y -> Z: mark blue';
    expect(marks(chain)).toEqual(['A>B', 'B>C=pink', 'X>Z', 'Y>Z=blue']);
    const out = edit(chain, { op: 'edgeLabel', edge: 0, label: 'go' });
    expect(out).toContain('  B --> C\n');
    expect(marks(out)).toEqual(['A>B|go', 'B>C=pink', 'X>Z', 'Y>Z=blue']);
  });

  it('when the arrow itself changes: it follows, and its line says so', () => {
    expect(lineOf(edit(onBC, { op: 'reverse', edge: 1 }))).toEqual(['  %% lanka arrow C -> B: mark pink']);
    expect(lineOf(edit(onBC, { op: 'reconnect', edge: 1, to: 'A' }))).toEqual(['  %% lanka arrow B -> A: mark pink']);
    expect(lineOf(edit(onBC, { op: 'edgeLabel', edge: 1, label: 'paid' }))).toEqual(['  %% lanka arrow B -> C |paid|: mark pink']);
    const labelled = edit(onBC, { op: 'edgeLabel', edge: 1, label: 'paid' });
    expect(lineOf(edit(labelled, { op: 'edgeLabel', edge: 1, label: '' }))).toEqual(['  %% lanka arrow B -> C: mark pink']);
    expect(lineOf(edit(labelled, { op: 'edgeStyle', edge: 1, head: 'none' }))).toEqual(['  %% lanka arrow B -> C |paid|: mark pink']);
  });
});

describe('the mark goes with its arrow', () => {
  beforeAll(stands);

  it('when the arrow is deleted, and the rest of the diagram keeps its lines', () => {
    const both = `${onBC}\n  %% lanka B: planned`;
    expect(lineOf(edit(both, { op: 'deleteEdge', edge: 1 }))).toEqual(['  %% lanka B: planned']);
  });

  it('when a shape at either end is deleted', () => {
    expect(lineOf(edit(onBC, { op: 'deleteNode', id: 'C' }))).toEqual([]);
    expect(lineOf(edit(onBC, { op: 'deleteNode', id: 'B' }))).toEqual([]);
  });

  it('when a subgraph goes with it, or an arrow to the subgraph itself', () => {
    const grouped = 'flowchart LR\n  subgraph g[Group]\n    B --> C\n  end\n  A --> g\n  %% lanka arrow B -> C: mark pink\n  %% lanka arrow A -> g: mark blue';
    expect(lineOf(edit(grouped, { op: 'deleteGroup', id: 'g', keep: false }))).toEqual([]);
    expect(lineOf(edit(grouped, { op: 'deleteGroup', id: 'g', keep: true }))).toEqual(['  %% lanka arrow B -> C: mark pink']);
  });

  it("when an edit finds it gone already: a stale line is dropped, not moved", () => {
    const stale = `${CHAIN}\n  %% lanka arrow C -> A: mark pink`;
    expect(marks(stale)).toEqual(['A>B', 'B>C', 'B>D']);
    expect(lineOf(edit(stale, { op: 'rename', id: 'A', label: 'First' }))).toEqual([]);
  });

  it('and a shape line naming a gone shape still goes too', () => {
    expect(lineOf(edit(`${onBC}\n  %% lanka D: done`, { op: 'deleteNode', id: 'D' }))).toEqual(['  %% lanka arrow B -> C: mark pink']);
  });
});

describe('two arrows between the same shapes stay apart', () => {
  beforeAll(stands);

  const onNo = edit(YES_NO, { op: 'arrowLine', edge: 1, set: { mark: 'pink' } });
  const onSecond = edit(TWINS, { op: 'arrowLine', edge: 1, set: { mark: 'blue' } });

  it("by label: marking one leaves the other, and each has Mermaid's own id", () => {
    expect(marks(onNo)).toEqual(['A>B|yes', 'A>B|no=pink']);
    expect(model(onNo).edges.map((e) => e.mermaidId)).toEqual(['L_A_B_0', 'L_A_B_2']);
    expect(model(TWINS).edges.map((e) => e.mermaidId)).toEqual(['L_A_B_0', 'L_A_B_2', 'L_B_C_0']);
    expect(model('flowchart LR\n  A --> B\n  A --> B\n  A --> B').edges.map((e) => e.mermaidId)).toEqual(['L_A_B_0', 'L_A_B_2', 'L_A_B_3']);
  });

  it('by label: deleting the other keeps it on the right one', () => {
    expect(marks(edit(onNo, { op: 'deleteEdge', edge: 0 }))).toEqual(['A>B|no=pink']);
    expect(marks(edit(onNo, { op: 'deleteEdge', edge: 1 }))).toEqual(['A>B|yes']);
  });

  it('by label: reordered or deleted by hand', () => {
    expect(marks('flowchart LR\n  A -->|no| B\n  A -->|yes| B\n  %% lanka arrow A -> B |no|: mark pink')).toEqual(['A>B|no=pink', 'A>B|yes']);
    expect(marks('flowchart LR\n  A -->|no| B\n  %% lanka arrow A -> B |no|: mark pink')).toEqual(['A>B|no=pink']);
  });

  it('by label: both marked, one colour each, and each follows its own', () => {
    const both = edit(onNo, { op: 'arrowLine', edge: 0, set: { mark: 'green' } });
    expect(marks(both)).toEqual(['A>B|yes=green', 'A>B|no=pink']);
    expect(marks(edit(both, { op: 'reverse', edge: 0 }))).toEqual(['B>A|yes=green', 'A>B|no=pink']);
    expect(marks(edit(both, { op: 'edgeLabel', edge: 0, label: 'sure' }))).toEqual(['A>B|sure=green', 'A>B|no=pink']);
    expect(marks(edit(both, { op: 'edgeLabel', edge: 1, label: 'yes' }))).toEqual(['A>B|yes=green', 'A>B|yes=pink']);
  });

  it('by count, when two arrows say the same', () => {
    expect(lineOf(onSecond)).toEqual(['  %% lanka arrow A -> B #2: mark blue']);
    expect(marks(onSecond)).toEqual(['A>B', 'A>B=blue', 'B>C']);
  });

  it('by count: deleting the twin before it keeps the mark, as the first now', () => {
    const out = edit(onSecond, { op: 'deleteEdge', edge: 0 });
    expect(lineOf(out)).toEqual(['  %% lanka arrow A -> B: mark blue']);
    expect(marks(out)).toEqual(['A>B=blue', 'B>C']);
  });

  it("by count: deleting the marked twin doesn't hand the mark to the other", () => {
    expect(marks(edit(onSecond, { op: 'deleteEdge', edge: 1 }))).toEqual(['A>B', 'B>C']);
    const first = edit(TWINS, { op: 'arrowLine', edge: 0, set: { mark: 'blue' } });
    expect(marks(edit(first, { op: 'deleteEdge', edge: 0 }))).toEqual(['A>B', 'B>C']);
  });

  it('by count: a third arrow reconnected onto them stays apart', () => {
    const out = edit(onSecond, { op: 'reconnect', edge: 2, from: 'A', to: 'B' });
    expect(marks(out)).toEqual(['A>B', 'A>B=blue', 'A>B']);
  });

  it('a new twin after the marked one changes nothing; an unmarked label above it neither', () => {
    expect(marks(`${onSecond.replace('  B --> C', '  B --> C\n  A --> B')}`)).toEqual(['A>B', 'A>B=blue', 'B>C', 'A>B']);
    expect(marks(`flowchart LR\n  A -->|retry| B\n  A --> B\n  %% lanka arrow A -> B: mark pink`)).toEqual(['A>B|retry', 'A>B=pink']);
  });

  it('a second line for the same arrow does nothing', () => {
    const twice = `${CHAIN}\n  %% lanka arrow B -> C: mark pink\n  %% lanka arrow B -> C: mark blue`;
    expect(marks(twice)).toEqual(['A>B', 'B>C=pink', 'B>D']);
    expect(lineOf(edit(twice, { op: 'flip' }))).toEqual(['  %% lanka arrow B -> C: mark pink']);
  });
});

describe('hand edits of an arrow', () => {
  beforeAll(stands);

  it("keep the mark when a lone arrow's label changes, and the next popover edit writes the new label", () => {
    const relabelled = 'flowchart LR\n  A -->|now| B\n  %% lanka arrow A -> B |then|: mark pink';
    expect(marks(relabelled)).toEqual(['A>B|now=pink']);
    expect(lineOf(edit(relabelled, { op: 'flip' }))).toEqual(['  %% lanka arrow A -> B |now|: mark pink']);
  });

  it('take a line without a label for the lone arrow between its shapes', () => {
    expect(marks('flowchart LR\n  A -->|yes| B\n  %% lanka arrow A -> B: mark pink')).toEqual(['A>B|yes=pink']);
  });

  it("keep a mark when its own label changes and the other arrow's mark holds", () => {
    const code = 'flowchart LR\n  A -->|sure| B\n  A -->|no| B\n  %% lanka arrow A -> B |yes|: mark green\n  %% lanka arrow A -> B |no|: mark pink';
    expect(marks(code)).toEqual(['A>B|sure=green', 'A>B|no=pink']);
  });

  it("don't guess between two arrows", () => {
    const code = 'flowchart LR\n  A -->|sure| B\n  A -->|no| B\n  %% lanka arrow A -> B |yes|: mark green';
    expect(marks(code)).toEqual(['A>B|sure', 'A>B|no']);
  });
});

describe("it's emphasis, not a fact", () => {
  beforeAll(stands);

  const doc = (body: string): FolderDoc => ({ folderName: 'x', manifest: decodeManifest({ id: 'c', title: 'x', blocks: [{ id: 'n', type: 'text' }] }), bodies: { n: body }, files: [] }) as unknown as FolderDoc;

  it('makes no item', () => {
    expect(itemsOf(doc(fence(onBC))).filter((i) => i.shape)).toEqual([]);
  });

  it('is no change to a note', () => {
    const was = fence(CHAIN);
    const now = fence(onBC);
    expect(withoutMarks(now)).toBe(was);
  });

  it('takes the mark off shape lines too, keeping their facts', () => {
    expect(withoutMarks('  %% lanka A: mark pink')).toBe('');
    expect(withoutMarks('x\n  %% lanka A: planned, mark pink\ny')).toBe('x\n  %% lanka A: planned\ny');
    expect(withoutMarks('%% a comment\nA %% b')).toBe('%% a comment\nA %% b');
  });
});

describe('reading arrow marks', () => {
  beforeAll(stands);

  it('lists them per note, with a key that names the arrow', () => {
    const two = `${fence(onBC)}\n\n---\n\n${fence(edit(YES_NO, { op: 'arrowLine', edge: 1, set: { mark: 'pink' } }))}\n\n${fence(edit(TWINS, { op: 'arrowLine', edge: 1, set: { mark: 'blue' } }))}`;
    expect(arrowMarks(two)).toEqual([
      { key: '1:B->C', from: 'B', to: 'C', mark: 'pink' },
      { key: '2:A->B|no|', from: 'A', to: 'B', label: 'no', mark: 'pink' },
      { key: '3:A->B#2', from: 'A', to: 'B', mark: 'blue' },
    ]);
    expect(shapeMarks(two)).toEqual([]);
  });

  it('skips stale lines and text-only diagrams', () => {
    expect(arrowMarks(fence(`${CHAIN}\n  %% lanka arrow C -> A: mark pink`))).toEqual([]);
    expect(arrowMarks(fence('flowchart LR\n  a-b --> c\n  %% lanka arrow a -> c: mark pink'))).toEqual([]);
  });

  it('finds the arrow it means, or says it is unsure', () => {
    const edges = model(`${YES_NO}\n  B --> C\n  C --> D\n  C --> D`).edges;
    expect(findArrow({ from: 'B', to: 'C', nth: 1 }, edges)).toMatchObject({ from: 'B', to: 'C' });
    expect(findArrow({ from: 'A', to: 'B', label: 'no', nth: 1 }, edges)).toMatchObject({ label: 'no' });
    expect(findArrow({ from: 'A', to: 'B', label: 'maybe', nth: 1 }, edges)).toBeUndefined();
    expect(findArrow({ from: 'A', to: 'B', nth: 1 }, edges)).toHaveLength(2);
    expect(findArrow({ from: 'Z', to: 'B', nth: 1 }, edges)).toBeUndefined();
    expect(findArrow({ from: 'C', to: 'D', nth: 2 }, edges)).toBe(edges[4]);
    const labelled = model('flowchart LR\n  A -->|yes| B').edges;
    expect(findArrow({ from: 'A', to: 'B', nth: 1 }, labelled)).toBe(labelled[0]);
  });
});
