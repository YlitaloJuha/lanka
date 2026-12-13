import { describe, expect, it } from 'vitest';
import { FLOW_FORMS, WORDLESS_FORMS, diagramModel, formSize, type DiagramModel } from './diagram.ts';
import { cleanFlows, freeLayout, insideShape, meetShape, midpoint, orderedLayout, placesOf, type FlowLayout, type FlowMeasure } from './flow-layout.ts';
import { findDiagramBlocks } from '../syntax/shorthand.ts';

const model = (code: string): DiagramModel => diagramModel(findDiagramBlocks('```mermaid\n' + code + '\n```')[0]!)!;

/** Seven pixels a letter, sixteen a line: the same sizes every run. */
const measure: FlowMeasure = {
  node: (n) => ({ w: n.label.length * 7, h: 16 }),
  edge: (l) => ({ w: l.length * 7, h: 16 }),
  group: (l) => ({ w: l.length * 7, h: 16 }),
};

const FC = `flowchart TD
  A[Start] --> B{Ok?}
  subgraph S [Inner]
    C[Work] --> D[Check]
  end
  B -->|yes| C
  B -.->|no| E((End))
  D ==> E`;

const centre = (l: FlowLayout, id: string) => {
  const b = l.nodes.get(id)!;
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
};

describe('the flowchart model the renderer draws', () => {
  it('reads shapes, labels, arrows with labels and line kinds, subgraphs and the direction', () => {
    const m = model(FC);
    expect(m.direction).toBe('TD');
    expect(m.nodes.map((n) => [n.id, n.label, n.shape, n.group])).toEqual([
      ['A', 'Start', 'box', undefined],
      ['B', 'Ok?', 'diamond', undefined],
      ['C', 'Work', 'box', 'S'],
      ['D', 'Check', 'box', 'S'],
      ['E', 'End', 'circle', undefined],
    ]);
    expect(m.edges.map((e) => [e.from, e.to, e.label, e.line, e.mermaidId])).toEqual([
      ['A', 'B', undefined, undefined, 'L_A_B_0'],
      ['C', 'D', undefined, undefined, 'L_C_D_0'],
      ['B', 'C', 'yes', undefined, 'L_B_C_0'],
      ['B', 'E', 'no', 'dotted', 'L_B_E_0'],
      ['D', 'E', undefined, 'thick', 'L_D_E_0'],
    ]);
    expect(m.groups).toEqual([{ id: 'S', label: 'Inner' }]);
  });
});

describe('shapes', () => {
  it('grow around their label, a diamond enough to hold it', () => {
    expect(formSize('box', { w: 40, h: 16 })).toEqual({ w: 72, h: 40 });
    const d = formSize('diamond', { w: 40, h: 16 });
    // The label's corner lies inside the diamond
    expect(insideShape('diamond', { x: 0, y: 0, ...d }, { x: d.w / 2 + 20, y: d.h / 2 + 8 })).toBe(true);
    const c = formSize('circle', { w: 40, h: 16 });
    expect(c.w).toBe(c.h);
  });

  it('joins wide captions at the icon tile in both layouts', () => {
    const m = model(`flowchart LR
      E@{ icon: "logos:rust", form: "rounded", label: "Engine: Rust, axum, Yjs sync" }
      DB@{ icon: "logos:sqlite", form: "rounded", label: "Journal and index (SQLite)" }
      E --> DB`);
    const layout = orderedLayout(m, measure);
    for (const l of [layout, orderedLayout(m, measure, { curves: true }), freeLayout(m, layout, placesOf(layout), measure)]) {
      const points = l.edges.get(0)!.points;
      expect(points[0]!.x).toBeCloseTo(centre(l, 'E').x + 28);
      expect(points.at(-1)!.x).toBeCloseTo(centre(l, 'DB').x - 28);
      expect(points.at(-1)!.y).toBeLessThan(l.nodes.get('DB')!.y + 56);
    }
  });

  it('end arrows on the drawn outline', () => {
    const box = { x: 0, y: 0, w: 100, h: 60 };
    // Into a diamond's left side from the left, at its middle: the left point
    expect(meetShape('diamond', box, { x: -50, y: 30 }, { x: 0, y: 30 })).toEqual({ x: 0, y: 30 });
    // Off the middle, the line reaches on into the slanted side
    const p = meetShape('diamond', box, { x: 25, y: -40 }, { x: 25, y: 0 });
    expect(p.x).toBe(25);
    expect(p.y).toBeCloseTo(15, 0);
  });

  it('measure a line’s middle along its length', () => {
    expect(midpoint([{ x: 0, y: 0 }, { x: 0, y: 10 }, { x: 30, y: 10 }])).toEqual({ x: 10, y: 10 });
  });
});

describe('Ordered (layered)', () => {
  it('gives a fixed graph the same places every time', () => {
    const a = orderedLayout(model(FC), measure);
    const b = orderedLayout(model(FC), measure);
    expect([...a.nodes]).toEqual([...b.nodes]);
    expect([...a.edges]).toEqual([...b.edges]);
    expect(placesOf(a)).toMatchInlineSnapshot(`
      {
        "A": {
          "x": 91,
          "y": 28,
        },
        "B": {
          "x": 91,
          "y": 116,
        },
        "C": {
          "x": 55.5,
          "y": 272,
        },
        "D": {
          "x": 55.5,
          "y": 356,
        },
        "E": {
          "x": 63.5,
          "y": 458,
        },
      }
    `);
  });

  it('lays the arrows out in layers down the page, or across it for LR', () => {
    const td = orderedLayout(model(FC), measure);
    expect(centre(td, 'A').y).toBeLessThan(centre(td, 'B').y);
    expect(centre(td, 'B').y).toBeLessThan(centre(td, 'C').y);
    expect(centre(td, 'C').y).toBeLessThan(centre(td, 'D').y);
    const lr = orderedLayout(model(FC.replace('flowchart TD', 'flowchart LR')), measure);
    expect(centre(lr, 'A').x).toBeLessThan(centre(lr, 'B').x);
    expect(centre(lr, 'B').x).toBeLessThan(centre(lr, 'C').x);
  });

  it('puts a new connected shape in the layer after its source', () => {
    const before = orderedLayout(model(FC), measure);
    const after = orderedLayout(model(FC + '\n  A --> F[New]'), measure);
    // B's layer: the rows overlap, A's lies above
    const [f, b] = [after.nodes.get('F')!, after.nodes.get('B')!];
    expect(f.y < b.y + b.h && f.y + f.h > b.y).toBe(true);
    expect(f.y).toBeGreaterThan(before.nodes.get('A')!.y + before.nodes.get('A')!.h);
  });

  it('wraps a subgraph around its shapes, its name on top', () => {
    const l = orderedLayout(model(FC), measure);
    const s = l.groups.get('S')!;
    for (const id of ['C', 'D']) {
      const n = l.nodes.get(id)!;
      expect(n.x).toBeGreaterThan(s.x);
      expect(n.y).toBeGreaterThan(s.title.y + s.title.h);
      expect(n.x + n.w).toBeLessThan(s.x + s.w);
      expect(n.y + n.h).toBeLessThan(s.y + s.h);
    }
  });

  it('runs arrows from shape to shape with their labels, and draws no invisible ones', () => {
    const l = orderedLayout(model(FC + '\n  A ~~~ E'), measure);
    const yes = l.edges.get(2)!;
    const b = l.nodes.get('B')!;
    const c = l.nodes.get('C')!;
    expect(yes.points[0]!.y).toBeGreaterThan(b.y);
    expect(yes.points[0]!.y).toBeLessThanOrEqual(b.y + b.h);
    expect(yes.points.at(-1)!.y).toBe(c.y);
    expect(yes.label).toMatchObject({ w: 21, h: 16 });
    expect(l.edges.has(5)).toBe(false);
    expect(l.view.w).toBeGreaterThan(0);
  });

  it('takes arrows to and from subgraphs', () => {
    const l = orderedLayout(model(FC + '\n  S --> E'), measure);
    expect(l.edges.get(5)!.points.length).toBeGreaterThan(1);
  });
});

describe('every form and subgraph', () => {
  it('sizes every form around its label, small marks at their own size', () => {
    const forms = Object.keys(FLOW_FORMS);
    const l = orderedLayout(model(`flowchart TB\n${forms.map((f, i) => `  n${i}@{ shape: ${f}, label: "Words here" }`).join('\n')}`), measure);
    forms.forEach((f, i) => {
      const b = l.nodes.get(`n${i}`)!;
      expect(b.form, f).toBe(f);
      expect(b.w, f).toBeGreaterThan(0);
      if (!WORDLESS_FORMS.has(f as never)) expect(b.w, f).toBeGreaterThanOrEqual(70);
    });
    expect(l.nodes.get(`n${forms.indexOf('sm-circ')}`)).toMatchObject({ w: 14, h: 14 });
    expect(formSize('fork', { w: 10, h: 10 }, 'LR')).toEqual({ w: 10, h: 70 });
  });

  it('sizes pictures from their text, else from the picture itself', () => {
    const m = model('flowchart LR\n  A@{ img: "files/a.png", label: "A", w: 80, h: 40 }\n  B@{ img: "files/b.png", label: "B", h: 30 }\n  C@{ img: "files/c.png", label: "C" }');
    const l = orderedLayout(m, { ...measure, picture: (p) => (p === 'files/b.png' ? { w: 200, h: 100 } : undefined) });
    expect(l.nodes.get('A')).toMatchObject({ w: 80, h: 40 + 6 + 16 });
    expect(l.nodes.get('B')).toMatchObject({ w: 60, h: 30 + 6 + 16 });
    expect(l.nodes.get('C')).toMatchObject({ w: 48, h: 48 + 6 + 16 });
  });

  it('turns a subgraph with a direction of its own when no arrow crosses its edge, as Mermaid did', () => {
    const own = orderedLayout(model('flowchart TB\n  T --> S\n  subgraph S\n    direction LR\n    A --> B --> C\n  end'), measure);
    expect(centre(own, 'A').y).toBeCloseTo(centre(own, 'C').y);
    expect(centre(own, 'A').x).toBeLessThan(centre(own, 'B').x);
    expect(centre(own, 'T').y).toBeLessThan(own.groups.get('S')!.y);
    const crossed = orderedLayout(model('flowchart TB\n  T --> A\n  subgraph S\n    direction LR\n    A --> B --> C\n  end'), measure);
    expect(centre(crossed, 'A').y).toBeLessThan(centre(crossed, 'C').y);
  });

  it('wraps subgraphs named only by a title, and nested ones inside their parent', () => {
    const l = orderedLayout(model('flowchart LR\n  subgraph Outer\n    subgraph "Inner one"\n      A --> B\n    end\n  end\n  B --> C'), measure);
    const [o, i] = [l.groups.get('Outer')!, l.groups.get('subGraph1')!];
    expect(i.x).toBeGreaterThan(o.x);
    expect(i.x + i.w).toBeLessThan(o.x + o.w);
    expect(l.nodes.get('A')!.x).toBeGreaterThan(i.x);
  });
});

describe('Freeflow', () => {
  it('keeps shapes where they were put, and subgraphs and arrows follow', () => {
    const m = model(FC);
    const ordered = orderedLayout(m, measure);
    const places = { ...placesOf(ordered), C: { x: 400, y: 300 } };
    const free = freeLayout(m, ordered, places, measure);
    expect(centre(free, 'C')).toEqual({ x: 400, y: 300 });
    expect(centre(free, 'A')).toEqual(placesOf(ordered).A);
    const s = free.groups.get('S')!;
    expect(s.x + s.w).toBeGreaterThan(400);
    const work = free.edges.get(1)!;
    expect(work.points).toHaveLength(2);
    expect(free.view.x + free.view.w).toBeGreaterThan(400);
  });

  it('places a new shape beside its placed neighbour, as Ordered would, without covering another', () => {
    const before = model(FC);
    const ordered = orderedLayout(before, measure);
    // Everything moved 500 right
    const places = Object.fromEntries(Object.entries(placesOf(ordered)).map(([id, p]) => [id, { x: p.x + 500, y: p.y }]));
    const after = model(FC + '\n  A --> F[New]');
    const next = orderedLayout(after, measure);
    const free = freeLayout(after, next, places, measure);
    const f = centre(free, 'F');
    expect(f.x - centre(free, 'A').x).toBeCloseTo(centre(next, 'F').x - centre(next, 'A').x);
    for (const [id, b] of free.nodes) if (id !== 'F') expect(b.x < free.nodes.get('F')!.x + free.nodes.get('F')!.w && b.x + b.w > free.nodes.get('F')!.x && b.y < free.nodes.get('F')!.y + free.nodes.get('F')!.h && b.y + b.h > free.nodes.get('F')!.y).toBe(false);
  });
});

describe('Freeflow arrows', () => {
  it('bend arrows between the same two shapes apart, either way', () => {
    const m = model('flowchart LR\n  A --> B\n  B --> A');
    const ordered = orderedLayout(m, measure);
    const free = freeLayout(m, ordered, placesOf(ordered), measure);
    const [one, two] = [free.edges.get(0)!, free.edges.get(1)!];
    expect(one.curved && two.curved).toBe(true);
    expect(one.points).toHaveLength(3);
    // Their bends lie on opposite sides of the straight line
    expect(Math.sign(one.points[1]!.y - centre(free, 'A').y)).toBe(-Math.sign(two.points[1]!.y - centre(free, 'A').y));
  });
});

describe('places beside the note', () => {
  it('keep numbers only, under the caps', () => {
    expect(cleanFlows({ '0': { A: { x: 1.234, y: 2 }, B: { x: 'no', y: 1 }, 'bad id': { x: 1, y: 1 } }, x: {} })).toEqual({ '0': { A: { x: 1.23, y: 2 } } });
    expect(cleanFlows({ '1': {} })).toEqual({ '1': {} });
    expect(cleanFlows([])).toBeUndefined();
    expect(cleanFlows({ '0': { A: { x: 1e9, y: 0 } } })).toEqual({ '0': {} });
  });
});
