import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { addTextNode, createGroup, createUndoManager, groupFrame, MAX_GAP, STACK_GAP, type Rect } from './canvas.ts';
import { FRAME_LABEL_ROOM, arrange, layoutOf, overlaps, withLayout, type Layout } from './layout.ts';
import { groupsMap, nodesMap } from './ydoc.ts';

const r = (id: string, x: number, y: number, h = 100, w = 200): Rect => ({ id, x, y, w, h });
const pos = (pts: { id: string; x: number; y: number }[]) => Object.fromEntries(pts.map((p) => [p.id, [p.x, p.y]]));
const lay = (rects: Rect[], frames: Layout['frames'] = [], locked: string[] = []): Layout => ({ rects, frames, locked: new Set(locked) });

describe('no overlaps', () => {
  it('nudges a placed note the least way off what it covers; nothing else moves', () => {
    // m was dropped on a: up is the shortest way out (a's top at 50, m 100 tall)
    const out = arrange(lay([r('m', 0, 0), r('a', 0, 50), r('b', 0, 180), r('c', 400, 0)]), { moved: ['m'] });
    expect(pos(out.points)).toEqual({ m: [0, 50 - 100 - STACK_GAP] });
  });

  it('leaves notes it does not touch alone', () => {
    expect(pos(arrange(lay([r('m', 0, 0), r('a', 0, 300)]), { moved: ['m'] }).points)).toEqual({ m: [0, 0] });
  });

  it('takes the nearest free spot, sideways when that is shorter', () => {
    // a column above and below: right of a is nearest
    const out = arrange(lay([r('m', 150, 80), r('a', 0, 0, 300), r('top', 0, -400, 300), r('low', 0, 330, 300)]), { moved: ['m'] });
    expect(pos(out.points)).toEqual({ m: [200 + STACK_GAP, 80] });
  });

  it('keeps a placed note off a frame and its label, and never moves the frame', () => {
    const out = arrange(lay([r('m', 0, 0, 200), r('f1', 0, 150), r('f2', 0, 276)], [{ id: 'f', members: ['f1', 'f2'] }]), { moved: ['m'], before: new Map([['f', groupFrame([r('f1', 0, 150), r('f2', 0, 276)])!]]) });
    // m's centre (100, 100) is outside the frame (it starts at 136): it goes up off the label at 106
    expect(pos(out.points)).toEqual({ m: [0, 150 - 14 - FRAME_LABEL_ROOM - 200 - STACK_GAP] });
  });

  it('never moves a locked note: the mover yields beside it', () => {
    const out = arrange(lay([r('m', 0, 50), r('lock', 0, 0), r('a', 0, 400)], [], ['lock']), { moved: ['m'] });
    expect(pos(out.points)).toEqual({ m: [0, 100 + STACK_GAP] });
  });

  it('keeps a note that grew in place and pushes what it now covers', () => {
    const out = arrange(lay([r('a', 0, 0, 300), r('b', 0, 200)]), { kept: ['a'] });
    expect(pos(out.points)).toEqual({ b: [0, 300 + STACK_GAP] });
  });

  it('settles every overlap with no change given, in reading order', () => {
    const out = arrange(lay([r('a', 0, 0, 300), r('b', 0, 200), r('c', 0, 400), r('d', 400, 50), r('e', 400, 120, 50)]));
    expect(pos(out.points)).toEqual({ b: [0, 326], c: [0, 452], e: [400, 176] });
  });

  it('a note grown inside a frame pushes the notes below it in that frame, and the frame grows over what is under it', () => {
    const frame = { id: 'f', members: ['m1', 'm2', 'm3'] };
    const out = arrange(lay([r('m1', 0, 0, 200), r('m2', 0, 100), r('m3', 300, 0, 50), r('below', 0, 300)], [frame]), { kept: ['m1'] });
    const at = pos(out.points);
    expect(at.m2).toEqual([0, 200 + STACK_GAP]);
    expect(at.m3).toBeUndefined();
    expect(at.below![1]).toBeGreaterThan(200 + STACK_GAP + 100);
    const rects = [r('m1', 0, 0, 200), r('m2', 0, at.m2![1]!), r('m3', 300, 0, 50), r('below', 0, at.below![1]!)];
    expect(overlaps(lay(rects, [frame]))).toBe(false);
  });

  it('never re-packs a frame when settling the whole canvas', () => {
    const out = arrange(lay([r('m1', 0, 0, 200), r('m2', 0, 100)], [{ id: 'f', members: ['m1', 'm2'] }]));
    expect(out.points).toEqual([]);
  });

  it('only moves what the change touches when asked to (guessed heights)', () => {
    const out = arrange(lay([r('m', 0, 0), r('a', 0, 50), r('old1', 800, 0), r('old2', 800, 50)]), { moved: ['m'], around: true });
    expect(pos(out.points)).toEqual({ m: [0, -76] });
  });

  it('tells whether anything overlaps, frames and their labels included', () => {
    expect(overlaps(lay([r('a', 0, 0), r('b', 0, 126)]))).toBe(false);
    expect(overlaps(lay([r('a', 0, 0), r('b', 0, 90)]))).toBe(true);
    // b is clear of the note but sits on the frame's label
    expect(overlaps(lay([r('a', 0, 0), r('m', 0, 130)], [{ id: 'f', members: ['m'] }]))).toBe(true);
    expect(overlaps(lay([r('a', 0, 0), r('m', 0, 200)], [{ id: 'f', members: ['m'] }]))).toBe(false);
    // Notes over each other inside a frame are the frame's own: the rules leave them
    expect(overlaps(lay([r('a', 0, 0), r('b', 0, 50)], [{ id: 'f', members: ['a', 'b'] }]))).toBe(false);
  });
});

describe('no stray notes', () => {
  it('holds a move at MAX_GAP from the nearest other note, and says which reach held it', () => {
    const out = arrange(lay([r('a', 0, 0), r('m', 2000, 40)]), { moved: ['m'] });
    expect(pos(out.points)).toEqual({ m: [200 + MAX_GAP, 40] });
    expect(out.held).toEqual({ x: -MAX_GAP, y: -MAX_GAP, w: 200 + 2 * MAX_GAP, h: 100 + 2 * MAX_GAP });
    expect(out.shift).toEqual({ x: 200 + MAX_GAP - 2000, y: 0 });
  });

  it('lets a move within the gap be', () => {
    const out = arrange(lay([r('a', 0, 0), r('m', 200 + MAX_GAP, 0)]), { moved: ['m'] });
    expect(out.held).toBeUndefined();
    expect(pos(out.points)).toEqual({ m: [200 + MAX_GAP, 0] });
  });

  it('holds a multi-selection as one, by the notes that stay', () => {
    const out = arrange(lay([r('a', 0, 0), r('m1', 3000, 3000), r('m2', 3300, 3000)]), { moved: ['m1', 'm2'] });
    const [a, b] = out.points;
    expect(Math.hypot(a!.x - 200, a!.y - 100)).toBeCloseTo(MAX_GAP);
    expect(b!.x - a!.x).toBeCloseTo(300);
    expect(b!.y).toBe(a!.y);
  });

  it('uses the nearest real note across a sparse selection, even at a diagonal', () => {
    const out = arrange(lay([r('a', 0, 0), r('b', 620, 660), r('c', -2000, 0)]), { moved: ['b', 'c'] });
    expect(out.shift).toEqual({ x: -84, y: -112 });
    expect(pos(out.points)).toEqual({ b: [536, 548], c: [-2084, -112] });
  });

  it('leaves a canvas’s first note free', () => {
    expect(arrange(lay([r('m', 9000, 9000)]), { moved: ['m'] }).points).toEqual([{ id: 'm', x: 9000, y: 9000 }]);
  });
});

describe('groups that latch', () => {
  const frame = { id: 'f', members: ['f1', 'f2'] };
  const inFrame = [r('f1', 0, 0), r('f2', 0, 126)];
  const before = new Map([['f', groupFrame(inFrame)!]]);

  it('joins the frame a moved note’s centre is in, where it was dropped; nothing in the frame moves', () => {
    // m dropped in the frame's free right half: it stays there and the frame grows round it
    const wide = [r('f1', 0, 0, 100, 500), r('f2', 0, 126)];
    const out = arrange(lay([...wide, r('m', 260, 120), r('far', 0, 700)], [frame]), { moved: ['m'], before: new Map([['f', groupFrame(wide)!]]) });
    expect(out.joined).toBe('f');
    expect(out.frames).toEqual([{ id: 'f', members: ['f1', 'f2', 'm'] }]);
    expect(pos(out.points)).toEqual({ m: [260, 120] });
  });

  it('nudges only the dropped note off a note of the frame it joins', () => {
    const out = arrange(lay([...inFrame, r('m', 0, 170), r('far', 0, 900)], [frame]), { moved: ['m'], before });
    expect(out.joined).toBe('f');
    expect(pos(out.points)).toEqual({ m: [0, 226 + STACK_GAP] });
  });

  it('leaves its frame when moved out of the frame as it was, and the notes left stay; a frame left empty goes', () => {
    const left = arrange(lay([r('f1', 0, 0), r('f2', 500, 0)], [frame]), { moved: ['f2'], before });
    expect(left.frames).toEqual([{ id: 'f', members: ['f1'] }]);
    expect(left.joined).toBeUndefined();
    expect(pos(left.points)).toEqual({ f2: [500, 0] });
    const alone = new Map([['g', groupFrame([r('g1', 0, 0)])!]]);
    const gone = arrange(lay([r('g1', 600, 0), r('x', 0, 300)], [{ id: 'g', members: ['g1'] }]), { moved: ['g1'], before: alone });
    expect(gone.frames).toEqual([{ id: 'g', members: [] }]);
  });

  it('holds a note in its frame until most of it is outside: a small pull out keeps it and the frame grows', () => {
    const near = arrange(lay([r('f1', 0, 0), r('f2', 150, 0)], [frame]), { moved: ['f2'], before });
    expect(near.frames).toEqual([]);
    expect(near.joined).toBe('f');
    const far = arrange(lay([r('f1', 0, 0), r('f2', 260, 0)], [frame]), { moved: ['f2'], before });
    expect(far.frames).toEqual([{ id: 'f', members: ['f1'] }]);
  });

  it('keeps frames as they are when asked not to latch (align, distribute)', () => {
    const out = arrange(lay([r('f1', 0, 0), r('f2', 500, 0)], [frame]), { moved: ['f2'], before, latch: false });
    expect(out.frames).toEqual([]);
  });

  it('stays in its frame when moved within it; the others stay put', () => {
    const out = arrange(lay([r('f1', 0, 0), r('f2', 30, 126)], [frame]), { moved: ['f2'], before });
    expect(out.frames).toEqual([]);
    expect(out.joined).toBe('f');
    expect(pos(out.points)).toEqual({ f2: [30, 126] });
  });

  it('moves a multi-selection the same way: into a frame together, out of their frames together', () => {
    const into = arrange(lay([...inFrame, r('m1', 20, 60, 40, 80), r('m2', 600, 60)], [frame]), { moved: ['m1', 'm2'], lead: 'm1', before });
    expect(into.frames).toEqual([{ id: 'f', members: ['f1', 'f2', 'm1', 'm2'] }]);
    const out = arrange(lay([r('f1', 0, 0), r('f2', 0, 126), r('x', 0, 400)], [{ id: 'f', members: ['f1', 'f2', 'x'] }]), {
      moved: ['f2', 'x'],
      lead: 'x',
      before: new Map([['f', groupFrame([r('f1', 0, 0), r('f2', 0, 126), r('x', 0, 252)])!]]),
    });
    expect(out.frames).toEqual([{ id: 'f', members: ['f1'] }]);
  });

  it('moves a frame whose notes all move as a whole, without latching, nudged as one off what it lands on', () => {
    const out = arrange(lay([r('f1', 1000, 0), r('f2', 1000, 126), r('a', 0, 0)], [frame]), { moved: ['f1', 'f2'], before });
    expect(out.frames).toEqual([]);
    expect(out.joined).toBeUndefined();
    expect(pos(out.points)).toEqual({ f1: [200 + MAX_GAP, 0], f2: [200 + MAX_GAP, 126] });
    // Dropped with its label on a: the frame goes down off a (its label starts at 16), its notes as they were
    const onto = arrange(lay([r('f1', 100, 60), r('f2', 100, 186), r('a', 0, 0)], [frame]), { moved: ['f1', 'f2'], frames: ['f'], before });
    const dy = 100 + STACK_GAP - (60 - 14 - FRAME_LABEL_ROOM);
    expect(pos(onto.points)).toEqual({ f1: [100, 60 + dy], f2: [100, 186 + dy] });
    // A frame dragged by its label moves as a whole even with one note
    const one = arrange(lay([r('g1', 300, 0), r('a', 0, 300)], [{ id: 'g', members: ['g1'] }]), { moved: ['g1'], frames: ['g'], before: new Map([['g', groupFrame([r('g1', 0, 0)])!]]) });
    expect(one.frames).toEqual([]);
    // A frame that came with its notes (an import) keeps them
    const fresh = arrange(lay([r('n1', 300, 0), r('a', 0, 0)], [{ id: 'new', members: ['n1'] }]), { moved: ['n1'], before: new Map() });
    expect(fresh.frames).toEqual([]);
  });
});

describe('the rules on a canvas', () => {
  const setup = () => {
    const doc = new Y.Doc();
    const a = addTextNode(doc, 0, 0, 'A');
    const b = addTextNode(doc, 0, 126, 'B');
    const c = addTextNode(doc, 600, 0, 'C');
    const um = createUndoManager(doc);
    return { doc, a, b, c, um };
  };
  const at = (doc: Y.Doc, id: string) => [nodesMap(doc).get(id)!.get('x'), nodesMap(doc).get(id)!.get('y')];
  const h = () => 100;

  it('reads the layout: rects with the heights given and frames; an old style.isLocked pins nothing', () => {
    const { doc, a, b } = setup();
    nodesMap(doc).get(a)!.set('style', { isLocked: true });
    const g = createGroup(doc, [a, b])!;
    const l = layoutOf(doc, h);
    expect(l.rects.find((x) => x.id === b)).toMatchObject({ x: 0, y: 126, h: 100 });
    expect(l.frames).toEqual([{ id: g, members: [a, b] }]);
    expect([...(l.locked ?? [])]).toEqual([]);
  });

  it('applies the rules to what an action changed, as one undo step', () => {
    const { doc, a, b, c, um } = setup();
    const before = { a: at(doc, a), b: at(doc, b) };
    withLayout(doc, h, () => nodesMap(doc).get(c)!.set('x', 0));
    // c landed on a: it went off it, up, and a and b stayed
    expect(at(doc, c)).toEqual([0, -126]);
    expect({ a: at(doc, a), b: at(doc, b) }).toEqual(before);
    um.undo();
    expect({ a: at(doc, a), b: at(doc, b) }).toEqual(before);
    expect(at(doc, c)).toEqual([600, 0]);
  });

  it('writes frames’ new members, and drops a frame left empty, in the same step', () => {
    const { doc, a, b, c, um } = setup();
    const g = createGroup(doc, [a, b])!;
    um.stopCapturing();
    // c's centre lands inside the frame on b: it joins and goes off b; b stays
    withLayout(doc, h, () => {
      nodesMap(doc).get(c)!.set('x', 0);
      nodesMap(doc).get(c)!.set('y', 150);
    });
    expect(groupsMap(doc).get(g)!.memberIDs).toEqual([a, b, c]);
    expect(at(doc, b)).toEqual([0, 126]);
    expect(at(doc, c)).toEqual([0, 252]);
    um.undo();
    expect(groupsMap(doc).get(g)!.memberIDs).toEqual([a, b]);
    expect(at(doc, c)).toEqual([600, 0]);
    const lone = createGroup(doc, [a, b])!;
    groupsMap(doc).set(lone, { ...groupsMap(doc).get(lone)!, memberIDs: [a] });
    withLayout(doc, h, () => nodesMap(doc).get(a)!.set('x', 900));
    expect(groupsMap(doc).has(lone)).toBe(false);
  });

  it('forms a group around its notes where they lie: no note moves, not even one the frame covers', () => {
    const { doc, a, b, um } = setup();
    // Notes overlapping inside, and one the frame will cover
    nodesMap(doc).get(b)!.set('y', 60);
    const inside = addTextNode(doc, 300, 0, 'D');
    const outside = addTextNode(doc, 230, 80, 'E');
    const was = [a, b, inside, outside].map((id) => at(doc, id));
    um.stopCapturing();
    const g = withLayout(doc, h, () => createGroup(doc, [a, b, inside]))!;
    expect([a, b, inside, outside].map((id) => at(doc, id))).toEqual(was);
    expect(groupsMap(doc).get(g)!.memberIDs).toEqual([a, b, inside]);
    um.undo();
    expect(groupsMap(doc).has(g)).toBe(false);
  });

  it('changes a group’s notes without moving any', () => {
    const { doc, a, b, c } = setup();
    const g = createGroup(doc, [a, b])!;
    const was = [a, b, c].map((id) => at(doc, id));
    withLayout(doc, h, () => groupsMap(doc).set(g, { ...groupsMap(doc).get(g)!, memberIDs: [a, b, c] }));
    withLayout(doc, h, () => groupsMap(doc).set(g, { ...groupsMap(doc).get(g)!, memberIDs: [a, c] }));
    expect([a, b, c].map((id) => at(doc, id))).toEqual(was);
  });
});

describe('growing notes push what is below', () => {
  it('a note grown inside a frame pushes the frame below it down whole, and the notes below that', () => {
    const above = { id: 'a', members: ['a1'] };
    const below = { id: 'b', members: ['b1', 'b2'] };
    const rects = [r('a1', 0, 0, 300), r('b1', 0, 160), r('b2', 0, 286), r('c', 0, 420)];
    const out = arrange(lay(rects, [above, below]), { kept: ['a1'], around: true });
    const at = pos(out.points);
    const bottom = 300 + 14 + STACK_GAP + 14 + FRAME_LABEL_ROOM;
    expect(at.a1).toBeUndefined();
    expect(at.b1![1]).toBeGreaterThanOrEqual(bottom);
    expect(at.b2![1]! - at.b1![1]!).toBe(126);
    expect(at.c).toBeDefined();
    const moved = rects.map((x) => ({ ...x, y: at[x.id]?.[1] ?? x.y }));
    expect(overlaps(lay(moved, [above, below]))).toBe(false);
  });

  it('a frame no change touches stays when it overlaps a loose note', () => {
    const f = { id: 'f', members: ['f1'] };
    const out = arrange(lay([r('f1', 0, 100), r('n', 0, 20)], [f]), {});
    expect(pos(out.points).f1).toBeUndefined();
  });
});
