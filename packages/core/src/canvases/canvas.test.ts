import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  addTextNode,
  alignRects,
  focusView,
  splitPageBreaks,
  bringToFront,
  createGroup,
  createUndoManager,
  deleteNodes,
  distributeRects,
  dropNodes,
  groupFrame,
  renameGroup,
  nodeDisplayTitle,
  setNodeTitle,
  setNodeWidth,
  snap,
  ungroup,
  estimateNoteHeight,
  PAGE_BREAK_ROOM,
  type Rect,
} from './canvas.ts';
import { DEFAULT_NODE_WIDTH, NEW_NOTE_WIDTH } from './format.ts';
import { applyTextDiff, groupsMap, nodePages, nodesMap } from './ydoc.ts';

const rects: Rect[] = [
  { id: 'a', x: 0, y: 0, w: 100, h: 50 },
  { id: 'b', x: 200, y: 100, w: 50, h: 100 },
  { id: 'c', x: 500, y: 40, w: 200, h: 20 },
];
const pos = (pts: { id: string; x: number; y: number }[]) => Object.fromEntries(pts.map((p) => [p.id, [p.x, p.y]]));

describe('align and distribute', () => {
  it('aligns to edges and centres of the bounding box', () => {
    // In one column a (0–50) and c (40–60) would overlap: c stacks under a, then b under c
    expect(pos(alignRects(rects, 'left'))).toEqual({ a: [0, 0], b: [0, 122], c: [0, 76] });
    expect(pos(alignRects(rects, 'right'))).toEqual({ a: [600, 0], b: [650, 122], c: [500, 76] });
    expect(pos(alignRects(rects, 'centerX'))).toEqual({ a: [300, 0], b: [325, 122], c: [250, 76] });
    expect(pos(alignRects(rects, 'top'))).toEqual({ a: [0, 0], b: [200, 0], c: [500, 0] });
    expect(pos(alignRects(rects, 'bottom'))).toEqual({ a: [0, 150], b: [200, 100], c: [500, 180] });
    expect(pos(alignRects(rects, 'centerY'))).toEqual({ a: [0, 75], b: [200, 50], c: [500, 90] });
  });

  it('stacks rects that aligning would put on top of each other', () => {
    const side = [
      { id: 'l', x: 0, y: 0, w: 300, h: 200 },
      { id: 'r', x: 400, y: 20, w: 300, h: 260 },
    ];
    expect(pos(alignRects(side, 'left'))).toEqual({ l: [0, 0], r: [0, 226] });
    const column = [
      { id: 't', x: 0, y: 0, w: 300, h: 200 },
      { id: 'b', x: 10, y: 260, w: 280, h: 100 },
    ];
    expect(pos(alignRects(column, 'top'))).toEqual({ t: [0, 0], b: [326, 0] });
    expect(pos(alignRects(column, 'left'))).toEqual({ t: [0, 0], b: [0, 260] });
  });

  it('needs two rects to align', () => {
    expect(alignRects(rects.slice(0, 1), 'left')).toEqual([]);
  });

  it('distributes centres evenly between the outermost', () => {
    // centres: a 50, c 600 → b's centre moves to 325
    expect(pos(distributeRects(rects, true))).toEqual({ a: [0, 0], b: [300, 100], c: [500, 40] });
    // by top: a 0, c 40, b 100; centres a 25, b 150 → c centre 87.5
    expect(pos(distributeRects(rects, false))).toEqual({ a: [0, 0], c: [500, 77.5], b: [200, 100] });
    expect(distributeRects(rects.slice(0, 2), true)).toEqual([]);
  });

  it('pads group frames and snaps to the grid', () => {
    expect(groupFrame(rects.slice(0, 2))).toEqual({ x: -14, y: -14, w: 278, h: 228 });
    expect(groupFrame([])).toBeUndefined();
    expect(snap(40)).toBe(52);
    expect(snap(12)).toBe(0);
  });
});

describe('node operations', () => {
  it('adds nodes in front and drops nodes to the front', () => {
    const doc = new Y.Doc();
    const a = addTextNode(doc, 10.123, 20);
    const b = addTextNode(doc, 300, 20);
    expect(nodesMap(doc).get(a)!.get('x')).toBe(10.12);
    expect(nodesMap(doc).get(b)!.get('z')).toBeGreaterThan(nodesMap(doc).get(a)!.get('z') as number);
    dropNodes(doc, [{ id: a, x: 50, y: 60 }]);
    const na = nodesMap(doc).get(a)!;
    expect([na.get('x'), na.get('y')]).toEqual([50, 60]);
    expect(na.get('z')).toBeGreaterThan(nodesMap(doc).get(b)!.get('z') as number);
  });

  it('makes a new note twice as wide as a saved note without a width', () => {
    const doc = new Y.Doc();
    expect(nodesMap(doc).get(addTextNode(doc, 0, 0))!.get('w')).toBe(560);
    expect(nodesMap(doc).get(addTextNode(doc, 0, 0, '', undefined, 300))!.get('w')).toBe(300);
    expect(NEW_NOTE_WIDTH).toBe(2 * DEFAULT_NODE_WIDTH);
  });

  it('skips bringToFront when already in front', () => {
    const doc = new Y.Doc();
    const a = addTextNode(doc, 0, 0);
    let updates = 0;
    doc.on('update', () => updates++);
    bringToFront(doc, [a]);
    expect(updates).toBe(0);
  });

  it('undoes a note editing session as one step, and canvas actions one at a time', () => {
    const doc = new Y.Doc();
    class Editor {}
    const editor = new Editor();
    const um = createUndoManager(doc, [Editor]);
    const a = addTextNode(doc, 0, 0, 'Plan');
    const page = nodePages(nodesMap(doc).get(a)!)!.get(0);
    for (const ch of ' and more') doc.transact(() => page.insert(page.length, ch), editor);
    um.stopCapturing();
    setNodeTitle(doc, a, 'Spec');
    expect(page.toString()).toBe('Plan and more');
    doc.transact(() => page.insert(0, '> '), 'someone else');
    um.undo();
    expect((nodesMap(doc).get(a)!.get('text') as { title?: string } | undefined)?.title).toBeUndefined();
    um.undo();
    expect(page.toString()).toBe('> Plan');
    um.undo();
    expect(nodesMap(doc).has(a)).toBe(false);
    expect(um.canUndo()).toBe(false);
  });

  it('sets and clears node titles as one undo step each', () => {
    const doc = new Y.Doc();
    const um = createUndoManager(doc);
    const a = addTextNode(doc, 0, 0);
    setNodeTitle(doc, a, '  Plan ');
    expect(nodesMap(doc).get(a)!.get('text')).toEqual({ title: 'Plan' });
    setNodeTitle(doc, a, '');
    expect(nodesMap(doc).get(a)!.get('text')).toEqual({});
    um.undo();
    expect(nodesMap(doc).get(a)!.get('text')).toEqual({ title: 'Plan' });
  });

  it('derives display titles, and a rename leaves the other notes as written', () => {
    const doc = new Y.Doc();
    const a = addTextNode(doc, 0, 0, '## Design Doc\nbody');
    const b = addTextNode(doc, 0, 300, 'see [[Design Doc]]');
    expect(nodeDisplayTitle(nodesMap(doc).get(a)!)).toBe('Design Doc');
    setNodeTitle(doc, a, 'Spec');
    expect(nodeDisplayTitle(nodesMap(doc).get(a)!)).toBe('Spec');
    expect(nodePages(nodesMap(doc).get(b)!)!.get(0).toString()).toBe('see [[Design Doc]]');
  });

  it('clamps width', () => {
    const doc = new Y.Doc();
    const a = addTextNode(doc, 0, 0);
    setNodeWidth(doc, a, 50);
    expect(nodesMap(doc).get(a)!.get('w')).toBe(200);
  });

  it('deleting nodes prunes groups', () => {
    const doc = new Y.Doc();
    const [a, b, c] = [addTextNode(doc, 0, 0), addTextNode(doc, 1, 0), addTextNode(doc, 2, 0)];
    const g1 = createGroup(doc, [a, b])!;
    const g2 = createGroup(doc, [b, c])!;
    deleteNodes(doc, [a]);
    expect(groupsMap(doc).get(g1)!.memberIDs).toEqual([b]);
    deleteNodes(doc, [b, c]);
    expect(groupsMap(doc).has(g1)).toBe(false);
    expect(groupsMap(doc).has(g2)).toBe(false);
  });

  it('groups need two existing members and are kept', () => {
    const doc = new Y.Doc();
    const [a, b] = [addTextNode(doc, 0, 0), addTextNode(doc, 1, 0)];
    expect(createGroup(doc, [a])).toBeUndefined();
    expect(createGroup(doc, [a, 'missing'])).toBeUndefined();
    const g = createGroup(doc, [a, b])!;
    renameGroup(doc, g, 'Frame');
    expect(groupsMap(doc).get(g)).toMatchObject({ title: 'Frame' });
    ungroup(doc, [g]);
    expect(groupsMap(doc).size).toBe(0);
  });
});

describe('undo', () => {
  it('undoes and redoes layout steps one at a time', () => {
    const doc = new Y.Doc();
    const um = createUndoManager(doc);
    const a = addTextNode(doc, 0, 0);
    dropNodes(doc, [{ id: a, x: 100, y: 0 }]);
    dropNodes(doc, [{ id: a, x: 200, y: 0 }]);
    um.undo();
    expect(nodesMap(doc).get(a)!.get('x')).toBe(100);
    um.undo();
    expect(nodesMap(doc).get(a)!.get('x')).toBe(0);
    um.redo();
    expect(nodesMap(doc).get(a)!.get('x')).toBe(100);
  });

  it('restores a deleted node with its text', () => {
    const doc = new Y.Doc();
    const um = createUndoManager(doc);
    const a = addTextNode(doc, 0, 0, 'keep this text');
    deleteNodes(doc, [a]);
    expect(nodesMap(doc).has(a)).toBe(false);
    um.undo();
    expect(nodePages(nodesMap(doc).get(a)!)!.get(0).toString()).toBe('keep this text');
  });

  it('ignores text edits and remote changes', () => {
    const doc = new Y.Doc();
    const um = createUndoManager(doc);
    const a = addTextNode(doc, 0, 0, 'one');
    um.clear();
    applyTextDiff(nodePages(nodesMap(doc).get(a)!)!.get(0), 'two');
    doc.transact(() => nodesMap(doc).get(a)!.set('x', 5), 'remote');
    expect(um.canUndo()).toBe(false);
  });
});

describe('pages', () => {
  const texts = (doc: Y.Doc, id: string) => nodePages(nodesMap(doc).get(id)!)!.toArray().map((t) => t.toString());

  it('turns typed page markers into pages, as one undo step', () => {
    const doc = new Y.Doc();
    const um = createUndoManager(doc);
    const a = addTextNode(doc, 0, 0, 'a');
    nodePages(nodesMap(doc).get(a)!)!.insert(1, [new Y.Text('b\n<!-- page -->\nc\n<!-- page -->\nd')]);
    um.clear();
    expect(splitPageBreaks(doc, a)).toBe(2);
    expect(texts(doc, a)).toEqual(['a', 'b', 'c', 'd']);
    expect(splitPageBreaks(doc, a)).toBe(-1);
    um.undo();
    expect(texts(doc, a)).toEqual(['a', 'b\n<!-- page -->\nc\n<!-- page -->\nd']);
  });
});

describe('focusView', () => {
  const screen = { w: 1000, h: 800 };

  it('caps the zoom for small nodes and centres them', () => {
    const v = focusView({ x: 100, y: 100, w: 200, h: 100 }, screen);
    expect(v.zoom).toBe(1.5);
    expect(v.x + (100 + 100) * v.zoom).toBeCloseTo(500);
    expect(v.y + (100 + 50) * v.zoom).toBeCloseTo(400);
  });

  it('fits wide nodes by width, down to the floor', () => {
    expect(focusView({ x: 0, y: 0, w: 1600, h: 300 }, screen).zoom).toBeCloseTo(904 / 1600);
    expect(focusView({ x: 0, y: 0, w: 4000, h: 300 }, screen).zoom).toBe(0.4);
  });

  it('fits a node between the caps', () => {
    expect(focusView({ x: 0, y: 0, w: 904, h: 100 }, screen).zoom).toBeCloseTo(1);
  });

  it('centres between side panels and fits the room left', () => {
    const v = focusView({ x: 0, y: 0, w: 800, h: 100 }, { ...screen, left: 300, right: 200 });
    expect(v.zoom).toBeCloseTo(404 / 800);
    const small = focusView({ x: 0, y: 0, w: 100, h: 100 }, { ...screen, left: 300, right: 200 });
    expect(small.x + 50 * small.zoom).toBeCloseTo(300 + 500 / 2);
  });

  it('fills the free width in page width mode, scrolling tall nodes', () => {
    const v = focusView({ x: 0, y: 0, w: 400, h: 2000 }, { ...screen, left: 200 }, { fit: 'width' });
    expect(v.zoom).toBeCloseTo((800 - 96) / 400);
    expect(v.x).toBeCloseTo(248);
    expect(v.y).toBeCloseTo(48);
    expect(v.maxHeight).toBeCloseTo((800 - 96) / v.zoom);
    expect(focusView({ x: 0, y: 0, w: 50, h: 50 }, screen, { fit: 'width' }).zoom).toBe(3);
  });

  it('keeps a tall node top in view and limits its height', () => {
    const v = focusView({ x: 0, y: 0, w: 300, h: 5000 }, screen);
    expect(v.zoom).toBe(0.85);
    expect(v.maxHeight).toBeCloseTo((800 - 96) / 0.85);
    expect(v.y).toBeCloseTo(48);
  });
});

describe('note height estimate', () => {
  it('counts wrapped lines by width, headings, code and diagrams', () => {
    expect(estimateNoteHeight('One line')).toBe(66);
    const long = 'word '.repeat(60);
    expect(estimateNoteHeight(long, 280)).toBeGreaterThan(estimateNoteHeight(long, 560));
    expect(estimateNoteHeight('# Title')).toBe(74);
    const flow = '# Steps\n```mermaid\nflowchart TD\n  A --> B\n  B --> C\n  C --> D\n```';
    expect(estimateNoteHeight(flow)).toBe(44 + 30 + 80 + 90 * 3);
    expect(estimateNoteHeight('```mermaid\nflowchart LR\n  A --> B\n```')).toBeLessThan(estimateNoteHeight('```mermaid\nflowchart TD\n  A --> B\n```'));
    // Pages draw stacked: every page counts, with a divider's room where each starts
    expect(estimateNoteHeight('Before\n<!-- page -->\n' + 'x\n'.repeat(100))).toBe(44 + 22 + PAGE_BREAK_ROOM + 100 * 22 + 8);
    expect(estimateNoteHeight('| A | B |\n|---|---|\n| 1 | 2 |')).toBe(44 + 2 * 37);
    expect(estimateNoteHeight('![Logo](/icon.png)', 360)).toBe(44 + 199);
    // Other Mermaid types show as code
    const kanban = '```mermaid\nkanban\n  todo[To do]\n    a[A]\n```';
    expect(estimateNoteHeight(kanban)).toBe(44 + 48 + 20 * 3);
    // A sequence diagram: its participants twice, and a row per message, note or block line
    expect(estimateNoteHeight('```mermaid\nsequenceDiagram\n  A->>B: hi\n  B-->>A: hello\n```')).toBe(44 + 160 + 44 * 2);
  });
});
