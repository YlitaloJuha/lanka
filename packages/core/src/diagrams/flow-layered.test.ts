import { describe, expect, it } from 'vitest';
import { diagramModel, type DiagramModel } from './diagram.ts';
import { insideShape, orderedLayout, type FlowBox, type FlowLayout, type FlowMeasure, type FlowPoint } from './flow-layout.ts';
import { findDiagramBlocks } from '../syntax/shorthand.ts';

// The properties of Lanka's own layered layout, on a set of fixtures

const model = (code: string): DiagramModel => diagramModel(findDiagramBlocks('```mermaid\n' + code + '\n```')[0]!)!;

const measure: FlowMeasure = {
  node: (n) => ({ w: n.label.length * 7, h: 16 }),
  edge: (l) => ({ w: l.length * 7, h: 16 }),
  group: (l) => ({ w: l.length * 7, h: 16 }),
};

const FIXTURES: Record<string, string> = {
  checkout: 'flowchart TD\n  A[Start] --> B{Ok?}\n  subgraph S [Inner]\n    C[Work] --> D[Check]\n  end\n  B -->|yes| C\n  B -.->|no| E((End))\n  D ==> E',
  order: 'flowchart LR\n  Cart([Cart]) --> Pay{Payment ok?}\n  Pay -- yes --> Done([Order placed])\n  Pay -- no --> Retry[Try again]\n  Retry --> Pay\n  Done --> Mail[Send receipt]\n  Done --> Stock[Update stock]\n  Stock --> Mail',
  services:
    'flowchart TB\n  subgraph Web\n    UI[Browser] --> API[API]\n  end\n  subgraph Data\n    DB[(Database)]\n    Cache[(Cache)]\n  end\n  API --> DB\n  API --> Cache\n  Cache --> DB\n  API -->|events| Queue[[Queue]]\n  Queue --> Worker[Worker]\n  Worker --> DB\n  Worker --> API',
  release: 'flowchart LR\n  A[Plan] --> B[Build]\n  B --> C[Test]\n  C -->|fail| B\n  C -->|pass| D[Release]\n  A --> D\n  B --> E[Docs]\n  E --> D\n  D --> F[Announce]\n  A --> G[Design] --> B',
  tangled: 'flowchart TD\n  B1\n  B2\n  B3\n  A1 --> B3\n  A2 --> B2\n  A3 --> B1\n  B1 --> C1\n  B3 --> C1',
  nested: 'flowchart BT\n  subgraph Outer\n    subgraph Inner\n      A --> B\n    end\n    C --> A\n  end\n  X --> B\n  B --> Y\n  Outer --> Z\n  Y --> X',
  parallel: 'flowchart RL\n  A -->|one| B\n  A -->|two| B\n  B --> A\n  A --> A\n  A --> C\n  C --> B',
  shapes: 'flowchart TD\n  A{Decide} --> B((Round))\n  A --> C{{Hex}}\n  B --> D[/Lean/]\n  C --> D\n  D --> E>Flag]\n  A --> E',
  own: 'flowchart TB\n  T --> S\n  subgraph S\n    direction LR\n    A --> B --> C\n  end\n  S --> U',
};

const layouts = (opts = {}) => Object.entries(FIXTURES).map(([name, code]) => [name, model(code), orderedLayout(model(code), measure, opts)] as const);

const overlap = (a: FlowBox, b: FlowBox) => a.x < b.x + b.w - 0.01 && a.x + a.w > b.x + 0.01 && a.y < b.y + b.h - 0.01 && a.y + a.h > b.y + 0.01;
const contains = (outer: FlowBox, inner: FlowBox) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

/** The groups that hold a shape or group, innermost first. */
function chain(m: DiagramModel, id: string): string[] {
  const parent = new Map((m.groups ?? []).map((g) => [g.id, g.parent]));
  const out: string[] = [];
  for (let g = m.nodes.find((n) => n.id === id)?.group ?? parent.get(id); g && !out.includes(g); g = parent.get(g)) out.push(g);
  return out;
}

/** Points where two different arrows' segments cross (not where they touch at a shared end). */
function crossings(l: FlowLayout): number {
  const segs: [number, FlowPoint, FlowPoint][] = [];
  for (const [i, e] of l.edges) if (!e.curved) e.points.slice(1).forEach((p, k) => segs.push([i, e.points[k]!, p]));
  const side = (a: FlowPoint, b: FlowPoint, c: FlowPoint) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  let n = 0;
  for (let i = 0; i < segs.length; i++)
    for (let j = i + 1; j < segs.length; j++) {
      const [ei, a, b] = segs[i]!;
      const [ej, c, d] = segs[j]!;
      if (ei === ej) continue;
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) n++;
    }
  return n;
}

describe('the layered layout', () => {
  it('never lays shapes over each other, and keeps every group around its own and off others', () => {
    for (const [name, m, l] of layouts()) {
      const boxes = [...l.nodes];
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i]![1], boxes[j]![1]), `${name}: ${boxes[i]![0]} / ${boxes[j]![0]}`).toBe(false);
      for (const [gid, g] of l.groups) {
        for (const [id, b] of l.nodes) {
          const inside = chain(m, id).includes(gid);
          if (inside) expect(contains(g, b), `${name}: ${id} in ${gid}`).toBe(true);
          else expect(overlap(g, b), `${name}: ${id} off ${gid}`).toBe(false);
        }
        for (const [oid, o] of l.groups) {
          if (oid === gid || chain(m, oid).includes(gid) || chain(m, gid).includes(oid)) continue;
          expect(overlap(g, o), `${name}: ${gid} / ${oid}`).toBe(false);
        }
      }
    }
  });

  it('keeps arrow labels clear of shapes and of each other', () => {
    for (const [name, , l] of layouts()) {
      const labels = [...l.edges].filter(([, e]) => e.label).map(([i, e]) => [i, e.label!] as const);
      for (const [i, b] of labels) for (const [id, n] of l.nodes) expect(overlap(b, n), `${name}: label ${i} / ${id}`).toBe(false);
      for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) expect(overlap(labels[i]![1], labels[j]![1]), `${name}: labels ${labels[i]![0]} / ${labels[j]![0]}`).toBe(false);
    }
  });

  it('ends every arrow on the outline of its shapes or subgraphs', () => {
    const near = (shape: string, box: FlowBox, p: FlowPoint, from: FlowPoint) => {
      // A step on into the shape is inside, a step back out is not
      const len = Math.hypot(p.x - from.x, p.y - from.y) || 1;
      const [ux, uy] = [(p.x - from.x) / len, (p.y - from.y) / len];
      const grown = { x: box.x - 0.01, y: box.y - 0.01, w: box.w + 0.02, h: box.h + 0.02 };
      return insideShape(shape, grown, { x: p.x + ux * 1.5, y: p.y + uy * 1.5 }) && !insideShape(shape, box, { x: p.x - ux * 1.5, y: p.y - uy * 1.5 });
    };
    for (const [name, m, l] of layouts()) {
      for (const e of m.edges) {
        const drawn = l.edges.get(e.index);
        if (!drawn || e.from === e.to) continue;
        const end = (id: string) => l.nodes.get(id) ?? (l.groups.has(id) ? { ...l.groups.get(id)!, form: 'rect' } : undefined);
        const [a, b] = [end(e.from)!, end(e.to)!];
        const p = drawn.points;
        expect(near(a.form, a, p[0]!, p[1]!), `${name}: ${e.from} → ${e.to} leaves ${e.from}`).toBe(true);
        expect(near(b.form, b, p.at(-1)!, p.at(-2)!), `${name}: ${e.from} → ${e.to} reaches ${e.to}`).toBe(true);
      }
    }
  });

  it('draws Lines with right angles only', () => {
    for (const [name, m, l] of layouts()) {
      for (const e of m.edges) {
        const drawn = l.edges.get(e.index);
        if (!drawn || drawn.curved) continue;
        const p = drawn.points;
        // The ends may slant onto a diamond or circle; the rest runs straight across or down
        for (let k = 2; k < p.length - 1; k++) {
          const [a, b] = [p[k - 1]!, p[k]!];
          expect(Math.abs(a.x - b.x) < 0.02 || Math.abs(a.y - b.y) < 0.02, `${name}: arrow ${e.index} segment ${k}`).toBe(true);
        }
      }
    }
  });

  it('gives the same input the same picture', () => {
    for (const [name, code] of Object.entries(FIXTURES)) {
      const [a, b] = [orderedLayout(model(code), measure), orderedLayout(model(code), measure)];
      expect(JSON.stringify([[...a.nodes], [...a.groups], [...a.edges], a.view]), name).toBe(JSON.stringify([[...b.nodes], [...b.groups], [...b.edges], b.view]));
    }
  });

  it('crosses arrows no more often than the text’s own order does, and less where it can', () => {
    const naive = new Map(layouts({ keepOrder: true }).map(([name, , l]) => [name, crossings(l)]));
    for (const [name, , l] of layouts()) expect(crossings(l), name).toBeLessThanOrEqual(naive.get(name)!);
    const tangled = orderedLayout(model(FIXTURES.tangled!), measure);
    expect(naive.get('tangled')).toBeGreaterThan(0);
    expect(crossings(tangled)).toBe(0);
  });

  it('follows every direction', () => {
    const at = (l: FlowLayout, id: string) => ({ x: l.nodes.get(id)!.x + l.nodes.get(id)!.w / 2, y: l.nodes.get(id)!.y + l.nodes.get(id)!.h / 2 });
    const chainOf = (dir: string) => orderedLayout(model(`flowchart ${dir}\n  A --> B --> C`), measure);
    expect(at(chainOf('TB'), 'A').y).toBeLessThan(at(chainOf('TB'), 'B').y);
    expect(at(chainOf('BT'), 'A').y).toBeGreaterThan(at(chainOf('BT'), 'B').y);
    expect(at(chainOf('LR'), 'A').x).toBeLessThan(at(chainOf('LR'), 'B').x);
    expect(at(chainOf('RL'), 'A').x).toBeGreaterThan(at(chainOf('RL'), 'B').x);
    // A straight chain stays straight
    expect(at(chainOf('LR'), 'A').y).toBe(at(chainOf('LR'), 'C').y);
  });

  it('keeps parallel arrows apart, and loops a shape’s arrow to itself', () => {
    const l = orderedLayout(model(FIXTURES.parallel!), measure);
    const [one, two] = [l.edges.get(0)!, l.edges.get(1)!];
    expect(JSON.stringify(one.points)).not.toBe(JSON.stringify(two.points));
    expect(l.edges.get(3)!.points.length).toBeGreaterThan(1);
  });

  it('lays out a large graph quickly', () => {
    const lines = ['flowchart TD'];
    for (let i = 0; i < 150; i++) lines.push(`  n${i} --> n${(i * 7 + 3) % 150}`, `  n${i} --> n${(i * 13 + 5) % 150}`);
    const start = performance.now();
    const l = orderedLayout(model(lines.join('\n')), measure);
    expect(l.nodes.size).toBe(150);
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
