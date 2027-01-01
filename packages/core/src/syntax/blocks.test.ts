import { describe, expect, it } from 'vitest';
import { BLOCKS, findBlocks, insertBlock, type BlockId } from './blocks.ts';

/** The text with the selection shown: `|` for a cursor, `[…]` for selected words. */
const shown = (r: { md: string; anchor: number; head: number }) =>
  r.anchor === r.head ? `${r.md.slice(0, r.anchor)}|${r.md.slice(r.anchor)}` : `${r.md.slice(0, r.anchor)}[${r.md.slice(r.anchor, r.head)}]${r.md.slice(r.head)}`;

/** Picks `id` for the `/query` that ends the text before `|`. */
function pick(text: string, id: BlockId) {
  const at = text.indexOf('|');
  if (at < 0) throw new Error('Expected a cursor marker');
  const md = text.slice(0, at) + text.slice(at + 1);
  const from = md.lastIndexOf('/', at);
  return shown(insertBlock(md, from, at, id));
}

describe('findBlocks', () => {
  const ids = (q: string) => findBlocks(q).map((b) => b.id);

  it('lists everything for a bare slash', () => {
    expect(ids('')).toEqual(BLOCKS.map((b) => b.id));
  });

  it('matches the start of the name first, then a word in it, then other words for it', () => {
    expect(ids('head')).toEqual(['h1', 'h2', 'h3']);
    expect(ids('heading 2')).toEqual(['h2']);
    expect(ids('h2')).toEqual(['h2']);
    expect(ids('list').slice(0, 3)).toEqual(['bullet', 'number', 'task']);
    expect(ids('todo')).toEqual(['task']);
    expect(ids('mermaid')).toEqual(['flowchart']);
    expect(ids('hr')).toEqual(['divider']);
    expect(ids('TABLE')).toEqual(['table']);
  });

  it('finds nothing for words no block goes by', () => {
    expect(ids('usr')).toEqual([]);
  });
});

describe('insertBlock', () => {
  it('turns a line that holds only the slash into the block', () => {
    expect(pick('/h2|', 'h2')).toBe('## |');
    expect(pick('/|', 'task')).toBe('- [ ] |');
    expect(pick('Intro\n/num|\nmore', 'number')).toBe('Intro\n1. |\nmore');
    expect(pick('  /bul|', 'bullet')).toBe('  - |');
  });

  it('replaces a bare list or heading mark', () => {
    expect(pick('- /task|', 'task')).toBe('- [ ] |');
    expect(pick('## /quo|', 'quote')).toBe('> |');
  });

  it('keeps the words after the slash on the line', () => {
    expect(pick('/h1| Plan', 'h1')).toBe('# |Plan');
  });

  it('puts a block after the words, on a line of its own', () => {
    expect(pick('Some words /h2|', 'h2')).toBe('Some words\n## |');
    expect(pick('Some words /code|', 'code')).toBe('Some words\n```\n|\n```');
  });

  it('writes links and math where the slash was', () => {
    expect(pick('See /link|', 'link')).toBe('See [[link text]](url)');
    expect(pick('Total /math|', 'math')).toBe('Total !(|)');
  });

  it('offers no links to notes', () => {
    expect(findBlocks('note').map((b) => b.label)).not.toContain('Link to a note');
  });

  it('fills a block with something to start from', () => {
    expect(pick('/table|', 'table')).toBe('| [Column 1] | Column 2 |\n| --- | --- |\n|  |  |');
    expect(pick('/callout|', 'callout')).toBe('> [!note]\n> |');
    expect(pick('/var|', 'variable')).toBe('@[name] = 1');
    expect(pick('/flow|', 'flowchart')).toBe('```mermaid\nflowchart LR\n    A --> B|\n```');
  });

  it('leaves a blank line where Markdown needs one', () => {
    expect(pick('Words\n/div|', 'divider')).toBe('Words\n\n---\n|');
    expect(pick('/div|', 'divider')).toBe('---\n|');
    expect(pick('Words\n/tab|\nMore', 'table')).toBe('Words\n\n| [Column 1] | Column 2 |\n| --- | --- |\n|  |  |\n\nMore');
  });
});
