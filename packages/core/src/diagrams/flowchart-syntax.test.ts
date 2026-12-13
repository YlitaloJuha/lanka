import { describe, expect, it } from 'vitest';
import { applyDiagramEdit, diagramModel, drawnDiagram, flowchartProblem, FLOW_FORMS, formOf, type DiagramModel } from './diagram.ts';
import { findDiagramBlocks } from '../syntax/shorthand.ts';
import { CANVAS_TEMPLATES, templateContent } from '../canvases/canvas-templates.ts';

const fence = (code: string) => '```mermaid\n' + code + '\n```';
const model = (code: string): DiagramModel | undefined => diagramModel({ kind: 'mermaid', start: 0, end: 0, body: code });
const must = (code: string): DiagramModel => {
  const m = model(code);
  if (!m) throw new Error(`${flowchartProblem(code)}\n${code}`);
  return m;
};
const edit = (code: string, e: Parameters<typeof applyDiagramEdit>[2]) => {
  const page = fence(code);
  return findDiagramBlocks(applyDiagramEdit(page, findDiagramBlocks(page)[0]!, e))[0]!.body;
};

describe('every flowchart Mermaid accepted', () => {
  it('reads each direction, flowchart-elk and a header ending in a semicolon', () => {
    for (const d of ['TB', 'TD', 'BT', 'RL', 'LR'] as const) expect(must(`flowchart ${d}\n  A --> B`).direction).toBe(d);
    expect(must('graph;\n  A --> B').direction).toBe('TB');
    expect(must('flowchart-elk LR\n  A --> B').direction).toBe('LR');
    expect(must('graph RL;\n  A-->B').nodes.map((n) => n.id)).toEqual(['A', 'B']);
  });

  it('draws every bracket shape, the asymmetric, double circle and leaning ones too', () => {
    const m = must('flowchart LR\n  A(((Stop))) --> B>Flag] --> C[\\Out\\] --> D[\\Hand/] --> E[/Prio\\]');
    expect(m.nodes.map((n) => [n.shape, formOf(n)])).toEqual([
      ['other', 'dbl-circ'],
      ['other', 'odd'],
      ['other', 'lean-l'],
      ['other', 'trap-t'],
      ['trapezoid', 'trap-b'],
    ]);
  });

  it('knows every @{ shape } name and alias Mermaid has', () => {
    const names = Object.values(FLOW_FORMS).flat();
    expect(names.length).toBeGreaterThan(80);
    for (const [form, aliases] of Object.entries(FLOW_FORMS))
      for (const name of [form, ...aliases]) expect(formOf(must(`flowchart LR\n  A@{ shape: ${name} }`).nodes[0]!), name).toBe(form);
    expect(formOf(must('flowchart LR\n  A@{ shape: nonsense }').nodes[0]!)).toBe('rect');
  });

  it('reads @{ } shapes over several lines, and labels over several lines', () => {
    const m = must('flowchart LR\n  A@{\n    shape: cyl,\n    label: "Orders"\n  } --> B["`Two\nlines`"]\n  B --> C');
    expect(m.nodes.map((n) => [n.id, n.label, n.shape])).toEqual([
      ['A', 'Orders', 'database'],
      ['B', '`Two\nlines`', 'box'],
      ['C', 'C', 'box'],
    ]);
    expect(m.edges).toHaveLength(2);
  });

  it('reads several statements on one line', () => {
    const m = must('graph TD\n  A-->B;B-->C; C --> D;\n  E[One]; F[Two]');
    expect(m.edges.map((e) => `${e.from}${e.to}`)).toEqual(['AB', 'BC', 'CD']);
    expect(m.nodes.map((n) => n.label)).toEqual(['A', 'B', 'C', 'D', 'One', 'Two']);
  });

  it('reads every arrow kind: lengths, dotted, thick, invisible, circle and cross ends, both ways', () => {
    const m = must('flowchart LR\n  A ---> B\n  B -..-> C\n  C ====> D\n  D --o E\n  E --x F\n  F o--o G\n  G x--x H\n  H <--> I\n  I ~~~ J\n  J --- K\n  K -.- L\n  L === M');
    expect(m.edges.map((e) => [e.style?.head ?? 'hidden', e.style?.both, e.line, e.ends])).toEqual([
      ['arrow', false, undefined, undefined],
      ['arrow', false, 'dotted', undefined],
      ['arrow', false, 'thick', undefined],
      ['arrow', false, undefined, { head: 'circle' }],
      ['arrow', false, undefined, { head: 'cross' }],
      ['arrow', true, undefined, { head: 'circle', tail: 'circle' }],
      ['arrow', true, undefined, { head: 'cross', tail: 'cross' }],
      ['arrow', true, undefined, undefined],
      ['hidden', undefined, undefined, undefined],
      ['none', false, undefined, undefined],
      ['none', false, 'dotted', undefined],
      ['none', false, 'thick', undefined],
    ]);
  });

  it('reads arrow ids and their animation, without making the id a shape', () => {
    const m = must('flowchart LR\n  A e1@--> B\n  B e2@==> C\n  e1@{ animate: true }\n  e2@{ animation: slow }');
    expect(m.nodes.map((n) => n.id)).toEqual(['A', 'B', 'C']);
    expect(m.edges.map((e) => e.animate)).toEqual(['fast', 'slow']);
    expect(m.edges[1]!.line).toBe('thick');
  });

  it('reads labels on arrows written every way', () => {
    const m = must('flowchart LR\n  A -->|plain| B\n  B -- inline --> C\n  C -->|"quoted (x)"| D\n  D -. dotted .-> E\n  E == thick ==> F\n  F ---|line| G');
    expect(m.edges.map((e) => e.label)).toEqual(['plain', 'inline', 'quoted (x)', 'dotted', 'thick', 'line']);
  });

  it('reads nested subgraphs, their directions, and subgraphs named only by a title', () => {
    const m = must('flowchart TB\n  subgraph Outer [The outside]\n    direction LR\n    subgraph Inner\n      A --> B\n    end\n  end\n  subgraph Title with spaces\n    C\n  end\n  subgraph "Quoted title"\n    D\n  end\n  B --> C');
    expect(m.groups).toEqual([
      { id: 'Outer', label: 'The outside', direction: 'LR' },
      { id: 'Inner', label: 'Inner', parent: 'Outer' },
      { id: 'subGraph2', label: 'Title with spaces', anon: true },
      { id: 'subGraph3', label: 'Quoted title', anon: true },
    ]);
    expect(m.nodes.map((n) => [n.id, n.group])).toEqual([
      ['A', 'Inner'],
      ['B', 'Inner'],
      ['C', 'subGraph2'],
      ['D', 'subGraph3'],
    ]);
  });

  it('styles shapes, subgraphs and arrows with classDef, class, :::, style and linkStyle', () => {
    const m = must(
      [
        'flowchart LR',
        '  classDef default stroke-width:2px',
        '  classDef hot fill:#f96,stroke:#333,color:#fff',
        '  classDef big,loud font-weight:bold,font-size:18px',
        '  A:::hot --> B[Two]:::big',
        '  B --> C',
        '  class C hot',
        '  class C,B loud',
        '  style A stroke-dasharray: 5 5,fill:rgb(1, 2, 3)',
        '  subgraph S',
        '    D',
        '  end',
        '  style S fill:#eef',
        '  linkStyle 0 stroke:#f00,stroke-width:3px',
        '  linkStyle default color:#00f',
      ].join('\n'),
    );
    const css = new Map(m.nodes.map((n) => [n.id, n.css]));
    expect(css.get('A')).toEqual({ 'stroke-width': '2px', fill: 'rgb(1, 2, 3)', stroke: '#333', color: '#fff', 'stroke-dasharray': '5 5' });
    expect(css.get('B')).toEqual({ 'stroke-width': '2px', 'font-weight': 'bold', 'font-size': '18px' });
    expect(css.get('C')).toEqual({ 'stroke-width': '2px', fill: '#f96', stroke: '#333', color: '#fff', 'font-weight': 'bold', 'font-size': '18px' });
    expect(css.get('D')).toEqual({ 'stroke-width': '2px' });
    expect(m.groups![0]!.css).toEqual({ fill: '#eef' });
    expect(m.edges.map((e) => e.css)).toEqual([{ stroke: '#f00', 'stroke-width': '3px', color: '#00f' }, { color: '#00f' }]);
  });

  it('keeps only safe style values', () => {
    const m = must('flowchart LR\n  A\n  style A fill:url(http://x/a.svg),stroke:#333,background:red,color:expression(alert(1)),stroke-width:4px !important');
    expect(m.nodes[0]!.css).toEqual({ stroke: '#333', 'stroke-width': '4px' });
  });

  it('reads click lines as a tooltip and a safe link', () => {
    const m = must('flowchart LR\n  A --> B --> C --> D\n  click A "https://example.com/a" "Open A"\n  click B href "http://example.com/b" _blank\n  click C callback "Calls back"\n  click D "javascript:alert(1)"');
    expect(m.nodes.map((n) => [n.link, n.tooltip])).toEqual([
      ['https://example.com/a', 'Open A'],
      ['http://example.com/b', undefined],
      [undefined, 'Calls back'],
      [undefined, undefined],
    ]);
  });

  it('skips comments, directives and front matter, and keeps the title and accessible text', () => {
    const m = must('---\ntitle: Order flow\nconfig:\n  look: handDrawn\n---\n%%{init: {"theme": "forest"}}%%\nflowchart LR\n  accTitle: Orders\n  accDescr: How an order moves\n  %% a comment; with A --> Z in it\n  A --> B');
    expect(m.title).toBe('Order flow');
    expect(m.description).toBe('How an order moves');
    expect(m.nodes.map((n) => n.id)).toEqual(['A', 'B']);
    expect(must('flowchart LR\n  accTitle: Only this\n  accDescr {\n    Two\n    lines\n  }\n  A').description).toBe('Two\nlines');
  });

  it('reads picture shapes with their size', () => {
    const n = must('flowchart LR\n  A@{ img: "files/logo.png", label: "Logo", w: 60, h: 40, constraint: on, form: rounded }').nodes[0]!;
    expect(n.image).toEqual({ path: 'files/logo.png', form: 'rounded', w: 60, h: 40 });
  });

  it('says which line it can’t read', () => {
    expect(flowchartProblem('flowchart LR\n  A --> B\n  A & --> C')).toBe('Line 3 isn’t flowchart syntax: A & --> C');
    expect(flowchartProblem('flowchart LR\n  subgraph S\n  A')).toBe('A subgraph has no end');
    expect(flowchartProblem('flowchart LR\n  A\n  end')).toBe('Line 3: end without a subgraph');
    expect(flowchartProblem('A --> B')).toBe('A flowchart starts with flowchart or graph');
    expect(flowchartProblem('flowchart LR\n  A --> B')).toBeUndefined();
  });

  it('keeps editing flowcharts that carry classes and several lines', () => {
    expect(edit('flowchart LR\n  A[One]:::hot --> B\n  classDef hot fill:#f96', { op: 'rename', id: 'A', label: 'Uno' })).toBe('flowchart LR\n  A[Uno]:::hot --> B\n  classDef hot fill:#f96');
    expect(edit('flowchart LR\n  A-->B;B-->C', { op: 'reverse', edge: 1 })).toBe('flowchart LR\n  A-->B\n  C --> B');
    expect(edit('---\ntitle: T\n---\nflowchart LR\n  A --> B', { op: 'flip' })).toBe('---\ntitle: T\n---\nflowchart TB\n  A --> B');
  });

  it('draws every flowchart in Lanka’s templates', () => {
    let n = 0;
    for (const t of CANVAS_TEMPLATES)
      for (const body of Object.values(templateContent(t, 'T').bodies))
        for (const b of findDiagramBlocks(body)) {
          if (b.kind !== 'mermaid') continue;
          expect(drawnDiagram(b.body), b.body).toBe('flowchart');
          must(b.body);
          n++;
        }
    expect(n).toBeGreaterThan(0);
  });
});

describe('which diagrams Lanka draws', () => {
  it('draws flowcharts and sequence diagrams; other types stay text', () => {
    expect(drawnDiagram('flowchart LR\n  A')).toBe('flowchart');
    expect(drawnDiagram('---\ntitle: x\n---\n%% hi\ngraph')).toBe('flowchart');
    expect(drawnDiagram('%%{init: {}}%%\nsequenceDiagram\n  A->>B: hi')).toBe('sequence');
    for (const other of ['classDiagram', 'stateDiagram-v2', 'erDiagram', 'gantt', 'pie', 'mindmap', 'journey', 'kanban', 'timeline', 'gitGraph', '']) expect(drawnDiagram(other)).toBeUndefined();
  });
});
