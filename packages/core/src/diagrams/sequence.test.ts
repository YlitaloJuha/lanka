import { describe, expect, it } from 'vitest';
import { layoutSequence, parseSequence, type SeqMeasure, type SequenceModel } from './sequence.ts';

const parse = (code: string): SequenceModel => {
  const out = parseSequence(code);
  if ('error' in out) throw new Error(out.error);
  return out;
};

/** Seven pixels a letter, sixteen a line. */
const measure: SeqMeasure = (text) => {
  const lines = text.split(/<br\s*\/?>/i);
  return { w: Math.max(...lines.map((l) => l.length * 7)), h: 16 * lines.length };
};

describe('sequence diagrams: the text', () => {
  it('reads participants and actors, with aliases, types and the order they come in', () => {
    const m = parse('sequenceDiagram\n  participant A as Alice\n  actor B as Bob\n  participant D@{ "type": "database" }\n  participant Q@{ type: queue } as Jobs\n  C->>A: hi');
    expect(m.participants).toEqual([
      { id: 'A', label: 'Alice', kind: 'participant' },
      { id: 'B', label: 'Bob', kind: 'actor' },
      { id: 'D', label: 'D', kind: 'database' },
      { id: 'Q', label: 'Jobs', kind: 'queue' },
      { id: 'C', label: 'C', kind: 'participant' },
    ]);
  });

  it('only treats a complete trailing block as participant metadata', () => {
    const m = parse('sequenceDiagram\n  participant A@{old}@{ type: queue } as Jobs\n  participant B@{unfinished');
    expect(m.participants).toEqual([
      { id: 'A@{old}', label: 'Jobs', kind: 'queue' },
      { id: 'B@{unfinished', label: 'B@{unfinished', kind: 'participant' },
    ]);
  });

  it('reads every arrow kind', () => {
    const arrows = ['->', '-->', '->>', '-->>', '<<->>', '<<-->>', '-x', '--x', '-)', '--)'];
    const m = parse(`sequenceDiagram\n${arrows.map((a) => `  A${a}B: ${a}`).join('\n')}`);
    expect(m.items.map((i) => (i.kind === 'message' ? [i.line, i.head, !!i.both] : []))).toEqual([
      ['solid', 'none', false],
      ['dotted', 'none', false],
      ['solid', 'arrow', false],
      ['dotted', 'arrow', false],
      ['solid', 'arrow', true],
      ['dotted', 'arrow', true],
      ['solid', 'cross', false],
      ['dotted', 'cross', false],
      ['solid', 'open', false],
      ['dotted', 'open', false],
    ]);
    expect(m.items.map((i) => (i.kind === 'message' ? i.text : ''))).toEqual(arrows);
  });

  it('reads activations, written out and as + and - on arrows', () => {
    const m = parse('sequenceDiagram\n  A->>+B: ask\n  activate C\n  B-->>-A: answer\n  deactivate C');
    expect(m.items).toEqual([
      { kind: 'message', from: 'A', to: 'B', text: 'ask', line: 'solid', head: 'arrow', activate: true },
      { kind: 'activate', who: 'C' },
      { kind: 'message', from: 'B', to: 'A', text: 'answer', line: 'dotted', head: 'arrow', deactivate: true },
      { kind: 'deactivate', who: 'C' },
    ]);
  });

  it('reads notes left of, right of and over one or two participants', () => {
    const m = parse('sequenceDiagram\n  Note left of A: one\n  note right of B: two\n  Note over A,B: three<br/>lines\n  Note over C: four');
    expect(m.items).toEqual([
      { kind: 'note', place: 'left', at: ['A'], text: 'one' },
      { kind: 'note', place: 'right', at: ['B'], text: 'two' },
      { kind: 'note', place: 'over', at: ['A', 'B'], text: 'three<br/>lines' },
      { kind: 'note', place: 'over', at: ['C'], text: 'four' },
    ]);
  });

  it('reads loop, alt/else, opt, par/and, critical/option, break and rect blocks, nested', () => {
    const m = parse(
      'sequenceDiagram\n  loop Every minute\n    alt ok\n      A->>B: yes\n    else not ok\n      A->>B: no\n    end\n  end\n  opt maybe\n  end\n  par one\n  and two\n  end\n  critical c\n  option o\n  end\n  break stop\n  end\n  rect rgb(200, 220, 255)\n  end',
    );
    expect(m.items.filter((i) => i.kind !== 'message').map((i) => ('type' in i ? `${i.kind}:${i.type}:${i.label}` : i.kind))).toEqual([
      'start:loop:Every minute',
      'start:alt:ok',
      'else:alt:not ok',
      'end',
      'end',
      'start:opt:maybe',
      'end',
      'start:par:one',
      'else:par:two',
      'end',
      'start:critical:c',
      'else:critical:o',
      'end',
      'start:break:stop',
      'end',
      'start:rect:',
      'end',
    ]);
    expect(m.items.find((i) => i.kind === 'start' && i.type === 'rect')).toMatchObject({ color: 'rgb(200, 220, 255)' });
  });

  it('reads autonumber, the title, boxes, create and destroy, and skips comments and links', () => {
    const m = parse(
      '---\ntitle: Front\n---\nsequenceDiagram\n  title Checkout\n  autonumber\n  %% a comment\n  box Aqua Shop side\n    participant A\n    participant B\n  end\n  box Bank\n    participant C\n  end\n  link A: Docs @ https://example.com\n  create participant D\n  A->>D: make\n  destroy D\n  D-->>A: gone',
    );
    expect(m.title).toBe('Checkout');
    expect(m.autonumber).toEqual({ start: 1, step: 1 });
    expect(m.boxes).toEqual([
      { label: 'Shop side', color: 'Aqua', members: ['A', 'B'] },
      { label: 'Bank', members: ['C'] },
    ]);
    expect(m.items.filter((i) => i.kind === 'create' || i.kind === 'destroy')).toEqual([
      { kind: 'create', who: 'D' },
      { kind: 'destroy', who: 'D' },
    ]);
    expect(parse('sequenceDiagram\n  autonumber 10 5\n  A->>B: x').autonumber).toEqual({ start: 10, step: 5 });
    expect(parse('---\ntitle: Front\n---\nsequenceDiagram\n  A->>B: x').title).toBe('Front');
  });

  it('says which line it can’t read', () => {
    expect(parseSequence('sequenceDiagram\n  A->>B: hi\n  A => B')).toEqual({ error: 'Line 3 isn’t sequence diagram syntax: A => B' });
    expect(parseSequence('sequenceDiagram\n  loop x\n  A->>B: hi')).toEqual({ error: 'A loop block has no end' });
    expect(parseSequence('sequenceDiagram\n  end')).toEqual({ error: 'Line 2: end without a block' });
    expect(parseSequence('sequenceDiagram\n  else x')).toEqual({ error: 'Line 2: else outside an alt block' });
  });
});

describe('sequence diagrams: the layout', () => {
  const CHAT = 'sequenceDiagram\n  participant A as Alice\n  participant B as Bob\n  participant C as Carol\n  A->>B: hi\n  B->>C: a much longer message that needs room\n  C-->>A: back';
  const lay = (code: string) => layoutSequence(parse(code), measure);

  it('puts participants left to right, far enough apart for their messages', () => {
    const l = lay(CHAT);
    const [a, b, c] = l.participants;
    expect(a!.x).toBeLessThan(b!.x);
    expect(c!.x - b!.x).toBeGreaterThanOrEqual('a much longer message that needs room'.length * 7);
    expect(b!.x - a!.x).toBeLessThan(c!.x - b!.x);
    // Boxes at the top and again at the bottom
    expect(a!.top.y).toBeLessThan(a!.bottom!.y);
    expect(l.view.w).toBeGreaterThan(c!.x);
  });

  it('runs messages down the page in order, from lifeline to lifeline', () => {
    const l = lay(CHAT);
    const ys = l.messages.map((m) => m.y);
    expect(ys).toEqual([...ys].sort((p, q) => p - q));
    expect(new Set(ys).size).toBe(3);
    const [, , back] = l.messages;
    expect(back!.x1).toBe(l.participants[2]!.x);
    expect(back!.x2).toBe(l.participants[0]!.x);
    expect(back!.text.y).toBeLessThan(back!.y);
  });

  it('loops a message to itself out to the right', () => {
    const l = lay('sequenceDiagram\n  A->>A: think\n  A->>B: then');
    const [self, next] = l.messages;
    expect(self!.self).toBe(true);
    expect(self!.x2).toBeGreaterThan(self!.x1);
    expect(next!.y).toBeGreaterThan(self!.y + 20);
  });

  it('draws activation bars from where they start to where they end, stacked', () => {
    const l = lay('sequenceDiagram\n  A->>+B: ask\n  B->>+B: self\n  B-->>-B: done\n  B-->>-A: answer');
    expect(l.activations).toHaveLength(2);
    const [outer, inner] = [...l.activations].sort((p, q) => p.y - q.y);
    expect(outer!.y).toBe(l.messages[0]!.y);
    expect(outer!.y + outer!.h).toBe(l.messages[3]!.y);
    expect(inner!.x).toBeGreaterThan(outer!.x);
  });

  it('places notes beside and over their participants', () => {
    const l = lay('sequenceDiagram\n  participant A\n  participant B\n  Note left of A: left\n  Note right of B: right\n  Note over A,B: both');
    const [a, b] = l.participants;
    const [left, right, over] = l.notes;
    expect(left!.x + left!.w).toBeLessThanOrEqual(a!.x);
    expect(right!.x).toBeGreaterThanOrEqual(b!.x);
    expect(over!.x).toBeLessThan(a!.x);
    expect(over!.x + over!.w).toBeGreaterThan(b!.x);
    expect(l.view.x).toBeLessThanOrEqual(left!.x);
  });

  it('frames blocks around their messages, nested ones inside, with dividers', () => {
    const l = lay('sequenceDiagram\n  loop Every minute\n    alt ok\n      A->>B: yes\n    else no\n      A->>B: no\n    end\n  end');
    const [loop, alt] = l.frames;
    expect(loop!.type).toBe('loop');
    expect(alt!.x).toBeGreaterThan(loop!.x);
    expect(alt!.y).toBeGreaterThan(loop!.y);
    expect(alt!.y + alt!.h).toBeLessThan(loop!.y + loop!.h);
    for (const m of l.messages) expect(m.y > alt!.y && m.y < alt!.y + alt!.h).toBe(true);
    expect(alt!.dividers).toHaveLength(1);
    expect(alt!.dividers[0]!.y).toBeGreaterThan(l.messages[0]!.y);
    expect(alt!.dividers[0]!.y).toBeLessThan(l.messages[1]!.y);
  });

  it('numbers messages, wraps boxes around their members, and starts a created participant at its message', () => {
    const l = lay('sequenceDiagram\n  autonumber\n  box Aqua Shop\n    participant A\n    participant B\n  end\n  A->>B: one\n  create participant D\n  B->>D: make\n  destroy D\n  D-->>B: bye');
    expect(l.messages.map((m) => m.number)).toEqual([1, 2, 3]);
    const box = l.boxes[0]!;
    const [a, b, d] = l.participants;
    expect(box.x).toBeLessThan(a!.x);
    expect(box.x + box.w).toBeGreaterThan(b!.x);
    expect(box.x + box.w).toBeLessThan(d!.x);
    expect(d!.top.y + d!.top.h / 2).toBeCloseTo(l.messages[1]!.y, 0);
    expect(d!.bottom).toBeUndefined();
    expect(d!.end).toBe(l.messages[2]!.y);
  });

  it('draws an empty diagram as a small, finite picture', () => {
    const v = lay('sequenceDiagram').view;
    for (const n of [v.x, v.y, v.w, v.h]) expect(Number.isFinite(n)).toBe(true);
  });

  it('gives the same picture for the same text', () => {
    expect(lay(CHAT)).toEqual(lay(CHAT));
  });
});

it('preserves labels, spacing, activation signs and colons in messages', () => {
  const parsed = parse([
    'sequenceDiagram',
    'title :  Jobs',
    'participant   Q  @{ type: queue }  as   Work queue',
    'actor   A  as  Alice',
    'A  -->>  + Q :  Start: job 3',
    'note over A, Q :  Batch: 1',
    'Q ->> - A: Done',
  ].join('\n'));
  expect(parsed.title).toBe('Jobs');
  expect(parsed.participants[0]).toEqual({ id: 'Q', kind: 'queue', label: 'Work queue' });
  expect(parsed.items[0]).toMatchObject({ from: 'A', to: 'Q', activate: true, text: 'Start: job 3' });
  expect(parsed.items[1]).toMatchObject({ at: ['A', 'Q'], text: 'Batch: 1' });
  expect(parsed.items[2]).toMatchObject({ from: 'Q', to: 'A', deactivate: true, text: 'Done' });
});

it('ignores alias separators in participant metadata and keeps them in the alias', () => {
  const m = parse('sequenceDiagram\n  participant D@{ "type": "database", "label": "Data as code" } as DB as service\n  D->>A: hi');
  expect(m.participants).toEqual([
    { id: 'D', label: 'DB as service', kind: 'database' },
    { id: 'A', label: 'A', kind: 'participant' },
  ]);
});
