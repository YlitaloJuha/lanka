import { describe, expect, it } from 'vitest';
import { addedShapes } from './changes.ts';

const fence = (code: string) => '```mermaid\n' + code + '\n```';

describe('added shapes', () => {
  it('lists what a diagram gained, by diagram number', () => {
    const a = `${fence('flowchart LR\n  A --> B')}\n\n${fence('flowchart LR\n  X')}`;
    const b = `${fence('flowchart LR\n  A --> B\n  B --> C\n  subgraph G\n    D\n  end')}\n\n${fence('flowchart LR\n  X\n  Y')}`;
    expect([...addedShapes(a, b)]).toEqual([
      [1, ['C', 'D', 'G']],
      [2, ['Y']],
    ]);
    expect(addedShapes(a, a).size).toBe(0);
  });
});
