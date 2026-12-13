import { beforeAll, describe, expect, it } from 'vitest';
import { applyDiagramEdit, diagramModel, parseFlowchart, type DiagramEdit } from './diagram.ts';
import { findDiagramBlocks } from '../syntax/shorthand.ts';

const fence = (code: string) => '```mermaid\n' + code + '\n```';

/** Applies an edit to the first diagram of `page`. */
function edit(page: string, e: DiagramEdit): string {
  return applyDiagramEdit(page, findDiagramBlocks(page)[0]!, e);
}

const FC = `flowchart LR
    A[Start] --> B{Decide}
    B -->|yes| C(Do it)
    B -- no --> D((Stop))
    %% a comment
    style D fill:#fdd`;

/** What the later tests stand on: their gate. */
const stands = () => {
  expect(parseFlowchart(FC)).toBeTruthy();
};

describe('flowchart model', () => {
  it('reads nodes, shapes, labels and edges with Mermaid ids', () => {
    const m = diagramModel(findDiagramBlocks(fence(FC))[0]!)!;
    expect(m.direction).toBe('LR');
    expect(m.nodes).toEqual([
      { id: 'A', label: 'Start', shape: 'box' },
      { id: 'B', label: 'Decide', shape: 'diamond' },
      { id: 'C', label: 'Do it', shape: 'rounded' },
      { id: 'D', label: 'Stop', shape: 'circle', color: 'custom', css: { fill: '#fdd' } },
    ]);
    expect(m.edges.map((e) => [e.from, e.to, e.label, e.mermaidId])).toEqual([
      ['A', 'B', undefined, 'L_A_B_0'],
      ['B', 'C', 'yes', 'L_B_C_0'],
      ['B', 'D', 'no', 'L_B_D_0'],
    ]);
  });

  it('reads arrow labels written without spaces', () => {
    const m = diagramModel(findDiagramBlocks(fence('graph LR\n  A -.state events.-> B\n  B ==go==> C\n  C --x--> D'))[0]!)!;
    expect(m.edges.map((e) => [e.label, e.style?.head])).toEqual([
      ['state events', 'arrow'],
      ['go', 'arrow'],
      ['x', 'arrow'],
    ]);
  });

  it('colours shapes with style lines', () => {
    const p = fence('graph LR\n  A[One] --> B[Two]');
    const blue = edit(p, { op: 'color', id: 'A', color: 'blue' });
    expect(blue).toBe(fence('graph LR\n  A[One] --> B[Two]\n  style A fill:#dbeafe,stroke:#3b82f6,color:#1e3a8a'));
    expect(diagramModel(findDiagramBlocks(blue)[0]!)!.nodes[0]!.color).toBe('blue');
    expect(edit(blue, { op: 'color', id: 'A', color: 'red' })).toBe(fence('graph LR\n  A[One] --> B[Two]\n  style A fill:#fee2e2,stroke:#ef4444,color:#7f1d1d'));
    expect(edit(blue, { op: 'color', id: 'A' })).toBe(p);
    expect(edit(blue, { op: 'deleteNode', id: 'A' })).toBe(fence('graph LR\n  B[Two]'));
  });

  it('numbers repeated pairs like Mermaid', () => {
    const m = diagramModel(findDiagramBlocks(fence('graph TD\nA --> B\nA -.-> B'))[0]!)!;
    expect(m.edges.map((e) => e.mermaidId)).toEqual(['L_A_B_0', 'L_A_B_2']);
  });

  it('keeps unsupported diagrams text-only', () => {
    for (const code of ['graph LR\nA & --> C', 'graph LR\nsubgraph S\nA --> B', 'graph LR\nA --> B\nend', 'sequenceDiagram\nA->>B: hi', 'A --> B']) {
      expect(diagramModel(findDiagramBlocks(fence(code))[0]!)).toBeUndefined();
    }
  });

  it('accepts quoted labels, other shapes and semicolons', () => {
    const fc = parseFlowchart('graph TB\n  A["Label (with) brackets"] --> B[[Sub]];\n  C>flag] --- D[/slant/]');
    expect(fc).toBeDefined();
    const m = diagramModel({ kind: 'mermaid', start: 0, end: 0, body: 'graph TB\n  A["Label (with) brackets"] --> B[[Sub]];' })!;
    expect(m.nodes[0]).toEqual({ id: 'A', label: 'Label (with) brackets', shape: 'box' });
    expect(m.nodes[1]!.shape).toBe('subroutine');
    expect(diagramModel({ kind: 'mermaid', start: 0, end: 0, body: 'graph TB\n  C>flag] --- D' })!.nodes[0]!.shape).toBe('other');
  });

  it('reads one-line @{ } shapes', () => {
    const m = diagramModel({ kind: 'mermaid', start: 0, end: 0, body: 'graph LR\n  W@{ shape: cloud, label: "Internet, public" } --> DB@{ shape: cylinder }\n  X@{ shape: bolt }' })!;
    expect(m.nodes).toEqual([
      { id: 'W', label: 'Internet, public', shape: 'cloud' },
      { id: 'DB', label: 'DB', shape: 'database' },
      { id: 'X', label: 'X', shape: 'other', form: 'bolt' },
    ]);
    expect(m.edges.map((e) => e.mermaidId)).toEqual(['L_W_DB_0']);
  });
});

const SUB = `flowchart TD
  subgraph UI["UI clients (web, HTML/JS)"]
    OP[Operator UI]
    TC[Test Config UI]
  end

  UI -->|"REST /api/v1"| API

  subgraph SRV["api-server (Python 3.11+)"]
    direction LR
    API["API layer<br/>FastAPI"]
    DB[("SQLite temp DB")]
  end

  API --> DB
  DI{{"Device Interface"}}
  DI --> R[Robot drivers]`;

describe('flowcharts with & groups', () => {
  beforeAll(stands);

  const AMP = `graph LR
  OP & TC -->|"REST"| API
  DM --> SEN[Sensor] & POS
  SEQ & DM --> LOG
  X["R&D"]`;
  const page = fence(AMP);

  it('reads every arrow in Mermaid order, with its id', () => {
    const m = diagramModel(findDiagramBlocks(page)[0]!)!;
    expect(m.edges.map((e) => [e.from, e.to, e.label, e.mermaidId])).toEqual([
      ['OP', 'API', 'REST', 'L_OP_API_0'],
      ['TC', 'API', 'REST', 'L_TC_API_0'],
      ['DM', 'SEN', undefined, 'L_DM_SEN_0'],
      ['DM', 'POS', undefined, 'L_DM_POS_0'],
      ['SEQ', 'LOG', undefined, 'L_SEQ_LOG_0'],
      ['DM', 'LOG', undefined, 'L_DM_LOG_0'],
    ]);
    expect(m.nodes.find((n) => n.id === 'SEN')).toEqual({ id: 'SEN', label: 'Sensor', shape: 'box' });
    expect(m.nodes.find((n) => n.id === 'X')!.label).toBe('R&D');
  });

  it('writes groups one arrow per line when edited', () => {
    expect(edit(page, { op: 'deleteEdge', edge: 1 })).toBe(
      fence(`graph LR
  OP -->|"REST"| API
  DM --> SEN[Sensor]
  DM --> POS
  SEQ --> LOG
  DM --> LOG
  X["R&D"]`),
    );
    expect(edit(page, { op: 'rename', id: 'SEN', label: 'Sensors' })).toContain('  DM --> SEN[Sensors]\n  DM --> POS');
    expect(edit(page, { op: 'reconnect', edge: 5, to: 'API' })).toContain('  SEQ --> LOG\n  DM --> API\n');
  });
});

describe('flowcharts with subgraphs', () => {
  beforeAll(stands);

  const page = fence(SUB);
  const lines = SUB.split('\n');
  const withLine = (after: string, line: string) => fence(lines.flatMap((l) => (l === after ? [l, line] : [l])).join('\n'));

  it('reads shapes inside subgraphs; subgraphs are arrow ends, not shapes', () => {
    const m = diagramModel(findDiagramBlocks(page)[0]!)!;
    expect(m.nodes.map((n) => n.id)).toEqual(['OP', 'TC', 'API', 'DB', 'DI', 'R']);
    expect(m.nodes.find((n) => n.id === 'DB')).toEqual({ id: 'DB', label: 'SQLite temp DB', shape: 'database', group: 'SRV' });
    expect(m.groups).toEqual([
      { id: 'UI', label: 'UI clients (web, HTML/JS)' },
      { id: 'SRV', label: 'api-server (Python 3.11+)', direction: 'LR' },
    ]);
    expect(m.edges.map((e) => [e.from, e.to, e.mermaidId])).toEqual([
      ['UI', 'API', 'L_UI_API_0'],
      ['API', 'DB', 'L_API_DB_0'],
      ['DI', 'R', 'L_DI_R_0'],
    ]);
  });

  it('adds a connected shape inside the source subgraph', () => {
    expect(edit(page, { op: 'add', from: 'TC' })).toBe(withLine('    TC[Test Config UI]', '    TC --> n1[New]'));
    expect(edit(page, { op: 'add', from: 'API' })).toBe(withLine('    DB[("SQLite temp DB")]', '    API --> n1[New]'));
    expect(edit(page, { op: 'add', from: 'DI' })).toBe(fence(`${SUB}\n  DI --> n1[New]`));
    expect(edit(page, { op: 'add', from: 'DI', shape: 'database' })).toBe(fence(`${SUB}\n  DI --> n1[(New)]`));
    expect(edit(page, { op: 'add', from: 'DI', shape: 'cloud' })).toBe(fence(`${SUB}\n  DI --> n1@{ shape: cloud, label: "New" }`));
  });

  it('knows which subgraph each shape sits in, and each subgraph direction', () => {
    const m = diagramModel(findDiagramBlocks(page)[0]!)!;
    expect(Object.fromEntries(m.nodes.map((n) => [n.id, n.group]))).toEqual({ OP: 'UI', TC: 'UI', API: 'SRV', DB: 'SRV', DI: undefined, R: undefined });
    expect(m.groups![1]).toEqual({ id: 'SRV', label: 'api-server (Python 3.11+)', direction: 'LR' });
  });

  it('renames a subgraph and sets its direction', () => {
    expect(edit(page, { op: 'renameGroup', id: 'UI', label: 'Clients' })).toBe(fence(SUB.replace('subgraph UI["UI clients (web, HTML/JS)"]', 'subgraph UI["Clients"]')));
    expect(edit(page, { op: 'groupDirection', id: 'UI', direction: 'LR' })).toBe(withLine('  subgraph UI["UI clients (web, HTML/JS)"]', '    direction LR'));
    expect(edit(page, { op: 'groupDirection', id: 'SRV', direction: 'TB' })).toBe(fence(SUB.replace('direction LR', 'direction TB')));
    expect(edit(page, { op: 'groupDirection', id: 'SRV' })).toBe(fence(SUB.replace('    direction LR\n', '')));
  });

  it('moves a subgraph past its neighbour, leaving the lines between', () => {
    const ui = lines.slice(1, 5).join('\n');
    const srv = lines.slice(8, 13).join('\n');
    const between = lines.slice(5, 8).join('\n');
    const moved = fence([lines[0], srv, between, ui, ...lines.slice(13)].join('\n'));
    expect(edit(page, { op: 'moveGroup', id: 'UI', by: 1 })).toBe(moved);
    expect(edit(page, { op: 'moveGroup', id: 'SRV', by: -1 })).toBe(moved);
    expect(edit(page, { op: 'moveGroup', id: 'UI', by: -1 })).toBe(page);
  });

  it('deletes a subgraph, keeping or removing its shapes', () => {
    expect(edit(page, { op: 'deleteGroup', id: 'UI', keep: true })).toBe(
      fence(SUB.replace('  subgraph UI["UI clients (web, HTML/JS)"]\n    OP[Operator UI]\n    TC[Test Config UI]\n  end\n', '  OP[Operator UI]\n  TC[Test Config UI]\n').replace('  UI -->|"REST /api/v1"| API\n', '')),
    );
    const gone = edit(page, { op: 'deleteGroup', id: 'SRV', keep: false });
    expect(gone).not.toMatch(/SRV|API|DB/);
    expect(gone).toContain('  DI --> R[Robot drivers]');
  });

  it('moves a shape into a subgraph or out to the top level', () => {
    expect(edit(page, { op: 'moveToGroup', id: 'DI', group: 'UI' })).toBe(
      fence(SUB.replace('  DI{{"Device Interface"}}\n', '').replace('    TC[Test Config UI]\n', '    TC[Test Config UI]\n    DI{{"Device Interface"}}\n')),
    );
    expect(edit(page, { op: 'moveToGroup', id: 'TC', group: 'SRV' })).toBe(
      fence(SUB.replace('    TC[Test Config UI]\n', '').replace('    DB[("SQLite temp DB")]\n', '    DB[("SQLite temp DB")]\n    TC[Test Config UI]\n')),
    );
    expect(edit(page, { op: 'moveToGroup', id: 'API' })).toBe(fence(`${SUB.replace('    API["API layer<br/>FastAPI"]\n', '')}\n  API["API layer<br/>FastAPI"]`));
    const arrow = fence('graph LR\n  subgraph G\n    A[One] --> B[Two]\n  end');
    expect(edit(arrow, { op: 'moveToGroup', id: 'A' })).toBe(fence('graph LR\n  subgraph G\n    B[Two]\n  end\n  A[One]\n  A --> B'));
  });

  it('adds a subgraph: with a new shape, around shapes, or inside another', () => {
    expect(edit(page, { op: 'addGroup' })).toBe(fence(`${SUB}\n  subgraph g1[Group]\n    n1[New]\n  end`));
    expect(edit(page, { op: 'addGroup', ids: ['DI'] })).toBe(fence(`${SUB.replace('  DI{{"Device Interface"}}\n', '')}\n  subgraph g1[Group]\n    DI{{"Device Interface"}}\n  end`));
    const nested = edit(page, { op: 'addGroup', ids: ['TC'], parent: 'UI' });
    expect(nested).toContain('    OP[Operator UI]\n    subgraph g1[Group]\n      TC[Test Config UI]\n    end\n  end');
    const m = diagramModel(findDiagramBlocks(nested)[0]!)!;
    expect(m.groups!.find((g) => g.id === 'g1')).toEqual({ id: 'g1', label: 'Group', parent: 'UI' });
    expect(m.nodes.find((n) => n.id === 'TC')!.group).toBe('g1');
  });

  it('adds a lone shape at the top level or inside a subgraph', () => {
    expect(edit(page, { op: 'addNode' })).toBe(fence(`${SUB}\n  n1[New]`));
    expect(edit(page, { op: 'addNode', group: 'SRV' })).toBe(withLine('    DB[("SQLite temp DB")]', '    n1[New]'));
    expect(edit(fence('graph LR\n  A --> B\n  subgraph E[Empty]\n  end'), { op: 'addNode', group: 'E' })).toBe(fence('graph LR\n  A --> B\n  subgraph E[Empty]\n    n1[New]\n  end'));
    expect(edit('{ a -> b }', { op: 'addNode' })).toBe('{ a -> b, New }');
  });

  it('connects at the top level', () => {
    expect(edit(page, { op: 'connect', from: 'OP', to: 'DB' })).toBe(fence(`${SUB}\n  OP --> DB`));
  });

  it('renames, deletes and reconnects without touching subgraph lines', () => {
    expect(edit(page, { op: 'rename', id: 'API', label: 'API' })).toBe(fence(SUB.replace('API["API layer<br/>FastAPI"]', 'API["API"]')));
    expect(edit(page, { op: 'deleteNode', id: 'TC' })).toBe(fence(SUB.replace('    TC[Test Config UI]\n', '')));
    expect(edit(page, { op: 'reconnect', edge: 0, to: 'DB' })).toBe(fence(SUB.replace('UI -->|"REST /api/v1"| API', 'UI -->|"REST /api/v1"| DB')));
    expect(edit(page, { op: 'flip' })).toBe(fence(SUB.replace('flowchart TD', 'flowchart LR')));
    expect(diagramModel(findDiagramBlocks(page)[0]!)!.edges[0]!.label).toBe('REST /api/v1');
    expect(edit(page, { op: 'edgeLabel', edge: 0, label: 'HTTP' })).toBe(fence(SUB.replace('|"REST /api/v1"|', '|"HTTP"|')));
  });
});

describe('shape popover actions on a flowchart', () => {
  beforeAll(stands);

  const page = `Intro\n${fence(FC)}\nAfter`;

  it('renames at the definition, quoting when needed', () => {
    expect(edit(page, { op: 'rename', id: 'C', label: 'Ship it' })).toBe(page.replace('C(Do it)', 'C(Ship it)'));
    expect(edit(page, { op: 'rename', id: 'A', label: 'Go (now)' })).toBe(page.replace('A[Start]', 'A["Go (now)"]'));
    expect(edit(fence('graph LR\nA["x"] --> B'), { op: 'rename', id: 'A', label: 'y' })).toBe(fence('graph LR\nA["y"] --> B'));
  });

  it('changes nothing for a no-op edit', () => {
    expect(edit(page, { op: 'reconnect', edge: 0, from: 'A', to: 'B' })).toBe(page);
    expect(edit(page, { op: 'rename', id: 'A', label: 'Start' })).toBe(page);
  });

  it('adds a label to a bare node at its first use', () => {
    const p = fence('graph LR\n  A --> B\n  B --> C');
    expect(edit(p, { op: 'rename', id: 'B', label: 'Middle' })).toBe(fence('graph LR\n  A --> B[Middle]\n  B --> C'));
  });

  it('changes shape keeping the label', () => {
    expect(edit(page, { op: 'shape', id: 'B', shape: 'circle' })).toBe(page.replace('B{Decide}', 'B((Decide))'));
    expect(edit(page, { op: 'shape', id: 'A', shape: 'rounded' })).toBe(page.replace('A[Start]', 'A(Start)'));
    expect(edit(page, { op: 'shape', id: 'A', shape: 'database' })).toBe(page.replace('A[Start]', 'A[(Start)]'));
    expect(edit(page, { op: 'shape', id: 'A', shape: 'trapezoid' })).toBe(page.replace('A[Start]', 'A[/Start\\]'));
  });

  it('writes @{ } for shapes without brackets, and back', () => {
    const cloud = edit(page, { op: 'shape', id: 'A', shape: 'cloud' });
    expect(cloud).toBe(page.replace('A[Start]', 'A@{ shape: cloud, label: "Start" }'));
    expect(edit(cloud, { op: 'shape', id: 'A', shape: 'hexagon' })).toBe(page.replace('A[Start]', 'A{{Start}}'));
    expect(edit(cloud, { op: 'rename', id: 'A', label: 'Web "edge"' })).toBe(page.replace('A[Start]', 'A@{ shape: cloud, label: "Web #quot;edge#quot;" }'));
    const p = fence('graph LR\n  A@{ shape: doc, label: "Spec", icon: "fa:file" } --> B');
    // A plain shape replaces an icon (Mermaid would draw the icon whatever the shape)
    expect(edit(p, { op: 'shape', id: 'A', shape: 'box' })).toBe(fence('graph LR\n  A[Spec] --> B'));
    expect(edit(p, { op: 'rename', id: 'A', label: 'Plan' })).toBe(fence('graph LR\n  A@{ shape: doc, label: "Plan", icon: "fa:file" } --> B'));
  });

  it('connects two existing shapes after the last statement', () => {
    expect(edit(page, { op: 'connect', from: 'A', to: 'D' })).toBe(page.replace('style D fill:#fdd', 'style D fill:#fdd\n    A --> D'));
    // Chains are split first, like every other edit
    expect(edit(fence('graph LR\n  A --> B --> C'), { op: 'connect', from: 'C', to: 'A' })).toBe(fence('graph LR\n  A --> B\n  B --> C\n  C --> A'));
  });

  it('connects a shape to itself as a loop, once', () => {
    const looped = page.replace('style D fill:#fdd', 'style D fill:#fdd\n    A --> A');
    expect(edit(page, { op: 'connect', from: 'A', to: 'A' })).toBe(looped);
    expect(edit(looped, { op: 'connect', from: 'A', to: 'A' })).toBe(looped);
  });

  it('skips an existing arrow or unknown shapes', () => {
    expect(edit(page, { op: 'connect', from: 'A', to: 'B' })).toBe(page);
    expect(edit(page, { op: 'connect', from: 'A', to: 'Z' })).toBe(page);
  });

  it('adds a connected shape after the last statement', () => {
    expect(edit(page, { op: 'add', from: 'C' })).toBe(page.replace('style D fill:#fdd', 'style D fill:#fdd\n    C --> n1[New]'));
  });

  it('deletes a shape and its arrows, keeping other definitions', () => {
    const p = fence('graph LR\n  A[Start] --> B[End]\n  B --> C');
    expect(edit(p, { op: 'deleteNode', id: 'A' })).toBe(fence('graph LR\n  B[End]\n  B --> C'));
    expect(edit(p, { op: 'deleteNode', id: 'C' })).toBe(fence('graph LR\n  A[Start] --> B[End]'));
  });

  it('flips direction', () => {
    expect(edit(page, { op: 'flip' })).toBe(page.replace('flowchart LR', 'flowchart TB'));
    expect(edit(fence('graph TD\nA-->B'), { op: 'flip' })).toBe(fence('graph LR\nA-->B'));
    expect(edit(fence('graph\nA-->B'), { op: 'flip' })).toBe(fence('graph LR\nA-->B'));
  });

  it('splits chains before editing', () => {
    const p = fence('graph LR\n  A[One] --> B --> C[Three]');
    expect(edit(p, { op: 'rename', id: 'B', label: 'Two' })).toBe(fence('graph LR\n  A[One] --> B[Two]\n  B --> C[Three]'));
  });
});

describe('icon and picture shapes', () => {
  beforeAll(stands);

  const page = fence('flowchart LR\n  A[Orders] --> B(Queue)\n  B --> C');
  const model = (p: string) => diagramModel(findDiagramBlocks(p)[0]!)!;

  it('turns a shape into an icon and back, keeping the label', () => {
    const icon = edit(page, { op: 'icon', id: 'A', icon: 'logos:aws-lambda', form: 'rounded' });
    expect(icon).toBe(page.replace('A[Orders]', 'A@{ shape: rect, label: "Orders", icon: "logos:aws-lambda", form: rounded }'));
    expect(model(icon).nodes[0]).toMatchObject({ id: 'A', label: 'Orders', icon: { name: 'logos:aws-lambda', form: 'rounded' } });
    expect(edit(icon, { op: 'icon', id: 'A' })).toBe(page);
    // Picking a plain shape drops the icon
    expect(edit(icon, { op: 'shape', id: 'A', shape: 'stadium' })).toBe(page.replace('A[Orders]', 'A([Orders])'));
  });

  it('shows a picture from the canvas files, at a bare node too', () => {
    const pic = edit(page, { op: 'image', id: 'C', img: 'files/logo.png' });
    expect(pic).toBe(page.replace('B --> C', 'B --> C@{ shape: rect, label: "C", img: "files/logo.png", h: 48, constraint: on }'));
    expect(model(pic).nodes[2]).toMatchObject({ id: 'C', image: { path: 'files/logo.png' } });
    // With a frame Lanka draws around it
    const framed = edit(pic, { op: 'image', id: 'C', img: 'files/logo.png', form: 'circle' });
    expect(framed).toContain('C@{ shape: rect, label: "C", img: "files/logo.png", form: circle, h: 48, constraint: on }');
    expect(model(framed).nodes[2]).toMatchObject({ image: { path: 'files/logo.png', form: 'circle' } });
    // An icon replaces the picture
    expect(edit(pic, { op: 'icon', id: 'C', icon: 'mdi:database' })).toContain('C@{ shape: rect, label: "C", icon: "mdi:database" }');
  });

  it('refuses names and paths it does not know', () => {
    expect(edit(page, { op: 'icon', id: 'A', icon: 'not an icon' })).toBe(page);
    expect(edit(page, { op: 'image', id: 'A', img: 'https://example.com/x.png' })).toBe(page);
    expect(edit(page, { op: 'image', id: 'A', img: 'files/../secret.png' })).toBe(page);
  });
});

describe('arrow popover actions on a flowchart', () => {
  beforeAll(stands);

  const page = fence('graph LR\n  A[Start] --> B[Mid]\n  B -->|go| C[End]');

  it('reconnects the target, keeping the old target defined', () => {
    expect(edit(page, { op: 'reconnect', edge: 0, to: 'C' })).toBe(fence('graph LR\n  B[Mid]\n  A[Start] --> C\n  B -->|go| C[End]'));
  });

  it('reconnects the source', () => {
    expect(edit(page, { op: 'reconnect', edge: 1, from: 'A' })).toBe(fence('graph LR\n  A[Start] --> B[Mid]\n  A -->|go| C[End]'));
  });

  it('reverses an arrow', () => {
    expect(edit(page, { op: 'reverse', edge: 1 })).toBe(fence('graph LR\n  A[Start] --> B[Mid]\n  C[End] -->|go| B'));
  });

  it('sets, changes and clears labels', () => {
    expect(edit(page, { op: 'edgeLabel', edge: 0, label: 'next' })).toBe(fence('graph LR\n  A[Start] -->|next| B[Mid]\n  B -->|go| C[End]'));
    expect(edit(page, { op: 'edgeLabel', edge: 1, label: '' })).toBe(fence('graph LR\n  A[Start] --> B[Mid]\n  B --> C[End]'));
    expect(edit(fence('graph LR\nA -- old --> B'), { op: 'edgeLabel', edge: 0, label: 'new' })).toBe(fence('graph LR\nA -->|new| B'));
  });

  it("quotes a label Mermaid would read as code: a function's brackets, braces", () => {
    expect(edit(page, { op: 'edgeLabel', edge: 0, label: 'charge(amount)' })).toBe(fence('graph LR\n  A[Start] -->|"charge(amount)"| B[Mid]\n  B -->|go| C[End]'));
    expect(edit(page, { op: 'edgeLabel', edge: 0, label: 'list[0] {id}' })).toBe(fence('graph LR\n  A[Start] -->|"list[0] {id}"| B[Mid]\n  B -->|go| C[End]'));
    const m = diagramModel(findDiagramBlocks(edit(page, { op: 'edgeLabel', edge: 0, label: 'charge(amount)' }))[0]!)!;
    expect(m.edges[0]!.label).toBe('charge(amount)');
  });

  it('deletes an arrow, keeping both shapes', () => {
    expect(edit(page, { op: 'deleteEdge', edge: 0 })).toBe(fence('graph LR\n  A[Start]\n  B[Mid]\n  B -->|go| C[End]'));
  });

  it('keeps arrow styles', () => {
    const p = fence('graph LR\nA -.-> B\nB ==> C');
    expect(edit(p, { op: 'reverse', edge: 0 })).toBe(fence('graph LR\nB -.-> A\nB ==> C'));
  });
});

describe('shorthand', () => {
  const page = 'Plan:\n{ Idea -> Draft -> Review, Review -> Draft }\nend';

  it('models labels as nodes with the generated Mermaid ids', () => {
    const m = diagramModel(findDiagramBlocks(page)[0]!)!;
    expect(m.nodes.map((n) => n.id)).toEqual(['Idea', 'Draft', 'Review']);
    expect(m.mermaidIds.get('Review')).toBe('n2');
    expect(m.edges.map((e) => e.mermaidId)).toEqual(['L_n0_n1_0', 'L_n1_n2_0', 'L_n2_n1_0']);
  });

  it('edits in place when the shorthand can say it', () => {
    expect(edit(page, { op: 'rename', id: 'Draft', label: 'Write' })).toBe('Plan:\n{ Idea -> Write, Write -> Review, Review -> Write }\nend');
    expect(edit(page, { op: 'add', from: 'Review' })).toBe('Plan:\n{ Idea -> Draft, Draft -> Review, Review -> Draft, Review -> New }\nend');
    expect(edit(page, { op: 'deleteNode', id: 'Idea' })).toBe('Plan:\n{ Draft -> Review, Review -> Draft }\nend');
    expect(edit(page, { op: 'reverse', edge: 0 })).toBe('Plan:\n{ Draft -> Idea, Draft -> Review, Review -> Draft }\nend');
    expect(edit(page, { op: 'deleteEdge', edge: 0 })).toBe('Plan:\n{ Draft -> Review, Review -> Draft, Idea }\nend');
    expect(edit(page, { op: 'reconnect', edge: 0, to: 'Review' })).toBe('Plan:\n{ Idea -> Review, Draft -> Review, Review -> Draft }\nend');
  });

  it('connects in place, dropping lone mentions of the two shapes', () => {
    expect(edit(page, { op: 'connect', from: 'Idea', to: 'Review' })).toBe('Plan:\n{ Idea -> Draft, Draft -> Review, Review -> Draft, Idea -> Review }\nend');
    expect(edit('{ a -> b, c }', { op: 'connect', from: 'c', to: 'a' })).toBe('{ a -> b, c -> a }');
    expect(edit(page, { op: 'connect', from: 'Idea', to: 'Draft' })).toBe(page);
    expect(edit(page, { op: 'connect', from: 'Idea', to: 'Idea' })).toBe('Plan:\n{ Idea -> Draft, Draft -> Review, Review -> Draft, Idea -> Idea }\nend');
  });

  it('keeps multi-line layout', () => {
    const p = '{\n  a -> b,\n  b -> c\n}';
    expect(edit(p, { op: 'rename', id: 'c', label: 'd' })).toBe('{\n  a -> b,\n  b -> d\n}');
  });

  it('turns into a Mermaid block for shapes, direction and arrow labels', () => {
    expect(edit('{ a -> b }', { op: 'shape', id: 'b', shape: 'diamond' })).toBe('```mermaid\ngraph LR\nn0["a"]\nn1{"b"}\nn0 --> n1\n```');
    expect(edit('{ a -> b }', { op: 'flip' })).toBe('```mermaid\ngraph TB\nn0["a"]\nn1["b"]\nn0 --> n1\n```');
    expect(edit('{ a -> b }', { op: 'edgeLabel', edge: 0, label: 'go' })).toBe('```mermaid\ngraph LR\nn0["a"]\nn1["b"]\nn0 -->|go| n1\n```');
  });
});

describe('findDiagramBlocks', () => {
  it('finds fences and shorthand in order, skipping other code', () => {
    const page = 'a\n```js\n{ x -> y }\n```\n{ p -> q }\n```mermaid\ngraph LR\nA-->B\n```\n~~~mermaid\npie\n~~~';
    expect(findDiagramBlocks(page).map((b) => [b.kind, b.start, b.end])).toEqual([
      ['shorthand', 4, 4],
      ['mermaid', 5, 8],
      ['mermaid', 9, 11],
    ]);
  });

  it('runs an unclosed fence to the end, as Markdown draws it, and closes it on an edit', () => {
    const page = 'Feed\n\n```mermaid\nflowchart LR\n  A --> B';
    expect(findDiagramBlocks(page).map((b) => [b.start, b.end, b.body])).toEqual([[2, 5, 'flowchart LR\n  A --> B']]);
    expect(edit(page, { op: 'add', from: 'B' })).toBe('Feed\n\n```mermaid\nflowchart LR\n  A --> B\n  B --> n1[New]\n```');
  });
});
