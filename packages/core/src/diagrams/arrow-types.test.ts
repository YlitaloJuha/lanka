// Arrow types: what an arrow means (a call, an event, data…), kept on its `%% lanka arrow` line beside the highlighter.

import { describe, expect, it } from 'vitest';
import { applyDiagramEdit, diagramModel, type DiagramEdit } from './diagram.ts';
import { findDiagramBlocks } from '../syntax/shorthand.ts';
import { ARROW_TYPES, ARROW_TYPE_INFO, arrowLineText, arrowTypes, parseArrowLine, splitTrackLines, withoutMarks } from './track-lines.ts';

const fence = (code: string) => '```mermaid\n' + code + '\n```';
const edit = (code: string, e: DiagramEdit) => {
  const page = fence(code);
  return applyDiagramEdit(page, findDiagramBlocks(page)[0]!, e).split('\n').slice(1, -1).join('\n');
};
const model = (code: string) => diagramModel({ kind: 'mermaid', start: 0, end: 0, body: code })!;
const types = (code: string) => model(code).edges.map((e) => `${e.from}>${e.to}${e.type ? `=${e.type}` : ''}`);
const lineOf = (code: string) => splitTrackLines(code).lines;

const CHAIN = 'flowchart LR\n  A[One] --> B[Two]\n  B --> C[Three]\n  B --> D[Four]';
const onBC = edit(CHAIN, { op: 'arrowLine', edge: 1, set: { type: 'event' } });

describe('the types', () => {
  it('are ten with the plain flow line, each with a name, a meaning and a hint for its label', () => {
    expect(ARROW_TYPES).toEqual(['call', 'event', 'data', 'depends', 'error', 'blocks', 'handoff', 'trigger', 'physical']);
    for (const t of ARROW_TYPES) expect(ARROW_TYPE_INFO[t]).toEqual({ name: expect.any(String), means: expect.any(String), hint: expect.any(String) });
  });
});

describe('an arrow line with a type', () => {
  it('reads and writes it, before the mark', () => {
    const line = parseArrowLine('  %% lanka arrow Pay -> Bank |no|: mark pink, type Call')!;
    expect(line).toEqual({ from: 'Pay', to: 'Bank', label: 'no', nth: 1, type: 'call', mark: 'pink', other: [] });
    expect(arrowLineText(line, '  ')).toBe('  %% lanka arrow Pay -> Bank |no|: type call, mark pink');
  });

  it('keeps a type Lanka does not know as written, and only the first one counts', () => {
    expect(parseArrowLine('%% lanka arrow A -> B: type banana')).toEqual({ from: 'A', to: 'B', nth: 1, other: ['type banana'] });
    expect(parseArrowLine('%% lanka arrow A -> B: type data, type call')).toMatchObject({ type: 'data', other: ['type call'] });
  });
});

describe('setting a type', () => {
  it('writes one line, replaces the type and clears it', () => {
    expect(onBC).toBe(`${CHAIN}\n  %% lanka arrow B -> C: type event`);
    expect(types(onBC)).toEqual(['A>B', 'B>C=event', 'B>D']);
    const data = edit(onBC, { op: 'arrowLine', edge: 1, set: { type: 'data' } });
    expect(lineOf(data)).toEqual(['  %% lanka arrow B -> C: type data']);
    expect(edit(data, { op: 'arrowLine', edge: 1, set: { type: null } })).toBe(CHAIN);
  });

  it('shares the line with the highlighter, and each leaves the other', () => {
    const both = edit(edit(CHAIN, { op: 'arrowLine', edge: 1, set: { mark: 'pink' } }), { op: 'arrowLine', edge: 1, set: { type: 'call' } });
    expect(lineOf(both)).toEqual(['  %% lanka arrow B -> C: type call, mark pink']);
    expect(lineOf(edit(both, { op: 'arrowLine', edge: 1, set: { mark: null } }))).toEqual(['  %% lanka arrow B -> C: type call']);
    expect(lineOf(edit(both, { op: 'arrowLine', edge: 1, set: { type: null } }))).toEqual(['  %% lanka arrow B -> C: mark pink']);
    expect(model(both).edges[1]).toMatchObject({ type: 'call', mark: 'pink' });
    expect(edit(CHAIN, { op: 'arrowLine', edge: 1, set: { type: 'call', mark: 'pink' } })).toBe(both);
  });

  it('settles a type part Lanka could not read', () => {
    const odd = `${CHAIN}\n  %% lanka arrow B -> C: type banana, later`;
    expect(lineOf(edit(odd, { op: 'arrowLine', edge: 1, set: { type: 'error' } }))).toEqual(['  %% lanka arrow B -> C: type error, later']);
    expect(lineOf(edit(odd, { op: 'arrowLine', edge: 1, set: { type: null } }))).toEqual(['  %% lanka arrow B -> C: later']);
  });

  it('ignores a type that is none, and an arrow that is not there', () => {
    expect(edit(CHAIN, { op: 'arrowLine', edge: 1, set: { type: 'banana' as never } })).toBe(CHAIN);
    expect(edit(CHAIN, { op: 'arrowLine', edge: 9, set: { type: 'call' } })).toBe(CHAIN);
  });

  it('turns shorthand into the flowchart it renders as', () => {
    const page = '{ Search -> Notify -> Done }';
    const out = applyDiagramEdit(page, findDiagramBlocks(page)[0]!, { op: 'arrowLine', edge: 1, set: { type: 'trigger' } });
    expect(out).toContain('%% lanka arrow n1 -> n2: type trigger');
    expect(applyDiagramEdit(page, findDiagramBlocks(page)[0]!, { op: 'arrowLine', edge: 1, set: { type: null } })).toBe(page);
  });
});

describe('the type stays on its arrow', () => {
  it('when other arrows come and go, and when the arrow itself changes', () => {
    expect(types(edit(onBC, { op: 'deleteEdge', edge: 0 }))).toEqual(['B>C=event', 'B>D']);
    expect(types(edit(onBC, { op: 'connect', from: 'A', to: 'D' }))).toEqual(['A>B', 'B>C=event', 'B>D', 'A>D']);
    expect(lineOf(edit(onBC, { op: 'reverse', edge: 1 }))).toEqual(['  %% lanka arrow C -> B: type event']);
    expect(lineOf(edit(onBC, { op: 'edgeLabel', edge: 1, label: 'paid' }))).toEqual(['  %% lanka arrow B -> C |paid|: type event']);
    expect(lineOf(edit(onBC, { op: 'edgeStyle', edge: 1, head: 'none' }))).toEqual(['  %% lanka arrow B -> C: type event']);
  });

  it('and goes with it', () => {
    expect(lineOf(edit(onBC, { op: 'deleteEdge', edge: 1 }))).toEqual([]);
    expect(lineOf(edit(onBC, { op: 'deleteNode', id: 'C' }))).toEqual([]);
  });
});

describe("it's content, not emphasis", () => {
  it('counts as a change, and the highlighter beside it still does not', () => {
    expect(withoutMarks(fence(onBC))).toBe(fence(onBC));
    const marked = edit(onBC, { op: 'arrowLine', edge: 1, set: { mark: 'blue' } });
    expect(withoutMarks(fence(marked))).toBe(fence(onBC));
  });
});

describe('reading arrow types', () => {
  it('lists them per note, with the key agents name the arrow by', () => {
    const yesNo = edit('flowchart LR\n  A -->|yes| B\n  A -->|no| B', { op: 'arrowLine', edge: 1, set: { type: 'error' } });
    const two = `${fence(onBC)}\n\n---\n\n${fence(yesNo)}`;
    expect(arrowTypes(two)).toEqual([
      { key: '1:B->C', from: 'B', to: 'C', type: 'event' },
      { key: '2:A->B|no|', from: 'A', to: 'B', label: 'no', type: 'error' },
    ]);
  });
});

describe('arrow ends', () => {
  it('are an arrow or none, once or at both sides; the line is always the plain one', () => {
    const m = model('flowchart LR\nA -.-> B\nB <==> C\nC --o D\nD --- E\nE ~~~ F');
    expect(m.edges.map((e) => e.style)).toEqual([
      { head: 'arrow', both: false },
      { head: 'arrow', both: true },
      { head: 'arrow', both: false },
      { head: 'none', both: false },
      undefined,
    ]);
    const p = 'flowchart LR\n  A -->|go| B';
    expect(edit(p, { op: 'edgeStyle', edge: 0, head: 'none' })).toBe('flowchart LR\n  A ---|go| B');
    expect(edit(p, { op: 'edgeStyle', edge: 0, both: true })).toBe('flowchart LR\n  A <-->|go| B');
    expect(edit('flowchart LR\n  A -.->|go| B', { op: 'edgeStyle', edge: 0, both: true })).toBe('flowchart LR\n  A <-->|go| B');
    expect(edit('flowchart LR\n  A ~~~ B', { op: 'edgeStyle', edge: 0, head: 'arrow' })).toBe('flowchart LR\n  A ~~~ B');
  });
});
