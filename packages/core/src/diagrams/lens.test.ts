import { describe, expect, it } from 'vitest';
import { applyDiagramEdit, diagramModel, withGlassRoom } from './diagram.ts';
import { findDiagramBlocks } from '../syntax/shorthand.ts';
import { isCanvasRef, parseTrackLine, patchTrackLine, trackEdit, trackLineText, trackLinesOf } from './track-lines.ts';

const ID = '6F1A2B3C-0000-4000-8000-000000000001';

describe('the canvas inside a shape', () => {
  it('reads and writes a canvas part beside the others', () => {
    const line = parseTrackLine(`  %% lanka a: done, canvas ${ID}, mark yellow`)!;
    expect(line).toMatchObject({ id: 'a', state: 'done', canvas: ID, mark: 'yellow' });
    expect(line.other).toEqual([]);
    expect(trackLineText(line, '  ')).toContain(`canvas ${ID}`);
    expect(parseTrackLine(trackLineText(line)!)!.canvas).toBe(ID);
  });

  it('takes only what could be an id, and keeps the rest as written', () => {
    for (const bad of ['../../etc', 'a/b', 'x?y=1', 'a"b', '<img>', 'x'.repeat(5000)]) {
      const line = parseTrackLine(`%% lanka a: canvas ${bad}`)!;
      expect(line.canvas).toBeUndefined();
      expect(line.other).toEqual([`canvas ${bad}`]);
      expect(isCanvasRef(bad)).toBe(false);
    }
    expect(parseTrackLine('%% lanka a: canvas two words')!.canvas).toBeUndefined();
  });

  it('keeps the first when a line names two', () => {
    const line = parseTrackLine(`%% lanka a: canvas ${ID}, canvas other`)!;
    expect(line.canvas).toBe(ID);
    expect(line.other).toEqual(['canvas other']);
  });

  it('a patch sets it, null takes it out, a bad value changes nothing', () => {
    const base = { id: 'a', links: [], other: [] };
    expect(patchTrackLine(base, { canvas: ID }).canvas).toBe(ID);
    expect(patchTrackLine({ ...base, canvas: ID }, { canvas: null }).canvas).toBeUndefined();
    expect(patchTrackLine({ ...base, canvas: ID }, { canvas: '../x' }).canvas).toBe(ID);
    expect(patchTrackLine({ ...base, canvas: ID }, {}).canvas).toBe(ID);
  });

  it('the track edit writes the line, and an edit that removes the shape removes it', () => {
    const body = 'flowchart LR\n  a[Pay] --> b[Ship]';
    const set = trackEdit(body, 'a', { canvas: ID });
    expect(trackLinesOf(set)[0]!.canvas).toBe(ID);
    expect(trackLinesOf(trackEdit(set, 'a', { canvas: null }))).toEqual([]);
    const text = `\`\`\`mermaid\n${set}\n\`\`\`\n`;
    const after = applyDiagramEdit(text, findDiagramBlocks(text)[0]!, { op: 'deleteNode', id: 'a' });
    expect(after).not.toContain(ID);
  });

  it('draws a holder taller, in the drawn text only, whatever way its label is written', () => {
    const code = `flowchart LR\n  a[Pay] --> b["Ship it"]\n  b --> c(Done)\n  %% lanka a: canvas ${ID}\n  %% lanka b: canvas ${ID}\n  %% lanka c: done`;
    const drawn = withGlassRoom(code);
    expect(drawn).toContain('Pay<br/>&nbsp;');
    expect(drawn).toContain('Ship it<br/>&nbsp;');
    expect(drawn).not.toContain('Done<br/>');
    expect(drawn).toContain(`%% lanka a: canvas ${ID}`);
    const model = diagramModel(findDiagramBlocks(`\`\`\`mermaid\n${drawn}\n\`\`\`\n`)[0]!)!;
    expect(model.edges).toHaveLength(2);
    expect(withGlassRoom('flowchart LR\n  a[canvas] --> b')).toBe('flowchart LR\n  a[canvas] --> b');
    const diamond = withGlassRoom(`flowchart LR\n  a{Risk?} --> b\n  %% lanka a: canvas ${ID}`);
    expect(diamond).toContain('a["Risk?<br/>&nbsp;');
  });

  it('leaves an icon shape as it is', () => {
    const code = `flowchart LR\n  a@{ icon: "logos:aws-lambda", label: "Orders" } --> b[Ship]\n  %% lanka a: canvas ${ID}`;
    expect(withGlassRoom(code)).toBe(code);
  });
});
