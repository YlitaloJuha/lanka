// A canvas note: a whole canvas as a note of its own (block type `canvas`, `lens: { canvas }`), its format, the board's
// operations on it and copies.

import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { CANVAS_NODE, FILE_NODE, TEXT_NODE, decodeManifest, defaultContentPath } from './format.ts';
import { addCanvasNode, createUndoManager, lensTarget, setNodeCanvas, takeOutCanvas } from './canvas.ts';
import { nodePages, nodesMap } from './ydoc.ts';

const INNER = 'INNER-CANVAS-1';

describe('the format', () => {
  it('keeps a canvas note’s canvas, and drops one that isn’t an id', () => {
    const m = decodeManifest({ blocks: [{ id: 'a', type: CANVAS_NODE, lens: { canvas: INNER } }, { id: 'b', type: CANVAS_NODE, lens: { canvas: '../etc' } }, { id: 'c', type: CANVAS_NODE, lens: 'x' }] });
    expect(m.blocks.find((b) => b.id === 'a')!.lens).toEqual({ canvas: INNER });
    expect(m.blocks.find((b) => b.id === 'b')!.lens).toBeUndefined();
    expect(m.blocks.find((b) => b.id === 'c')!.lens).toBeUndefined();
  });

  it('has no body file', () => {
    expect(defaultContentPath({ id: 'a', type: CANVAS_NODE })).toBeUndefined();
  });
});

describe('on the board', () => {
  it('adds one in one undo step', () => {
    const doc = new Y.Doc();
    const um = createUndoManager(doc);
    const id = addCanvasNode(doc, INNER, 10, 20);
    expect(lensTarget(nodesMap(doc).get(id))).toBe(INNER);
    expect(nodesMap(doc).get(id)?.get('type')).toBe(CANVAS_NODE);
    um.undo();
    expect(nodesMap(doc).has(id)).toBe(false);
  });

  it('can show another canvas', () => {
    const doc = new Y.Doc();
    const id = addCanvasNode(doc, INNER, 0, 0);
    setNodeCanvas(doc, id, 'OTHER-2');
    expect(lensTarget(nodesMap(doc).get(id))).toBe('OTHER-2');
  });

  it('taken out, it is a plain note naming the canvas, one undo step', () => {
    const doc = new Y.Doc();
    const id = addCanvasNode(doc, INNER, 0, 0);
    const um = createUndoManager(doc);
    takeOutCanvas(doc, id, 'Gearbox');
    const node = nodesMap(doc).get(id)!;
    expect(node.get('type')).toBe(TEXT_NODE);
    expect(lensTarget(node)).toBeUndefined();
    expect(nodePages(node)!.get(0).toString()).toBe('Gearbox');
    um.undo();
    expect(lensTarget(nodesMap(doc).get(id))).toBe(INNER);
  });

  it('a text or file note has no canvas', () => {
    const doc = new Y.Doc();
    expect(lensTarget(undefined)).toBeUndefined();
    const m = new Y.Map<unknown>();
    doc.getMap('x').set('n', m);
    m.set('type', FILE_NODE);
    m.set('lens', { canvas: INNER });
    expect(lensTarget(m)).toBeUndefined();
  });
});

