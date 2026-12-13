// The editor's `/` menu: what it can write into a note, found by name, and where it goes.

export type BlockId =
  | 'h1'
  | 'h2'
  | 'h3'
  | 'bullet'
  | 'number'
  | 'task'
  | 'quote'
  | 'callout'
  | 'code'
  | 'table'
  | 'flowchart'
  | 'math'
  | 'variable'
  | 'divider'
  | 'link'
  | 'picture';

export interface Block {
  id: BlockId;
  label: string;
  /** The Markdown it writes, as the menu shows it. */
  syntax: string;
  /** Other words people look for it by. */
  words: string[];
}

export const BLOCKS: readonly Block[] = [
  { id: 'h1', label: 'Heading 1', syntax: '#', words: ['h1', 'title'] },
  { id: 'h2', label: 'Heading 2', syntax: '##', words: ['h2', 'subheading'] },
  { id: 'h3', label: 'Heading 3', syntax: '###', words: ['h3'] },
  { id: 'bullet', label: 'Bulleted list', syntax: '-', words: ['ul', 'unordered', 'bullets'] },
  { id: 'number', label: 'Numbered list', syntax: '1.', words: ['ol', 'ordered', 'numbers'] },
  { id: 'task', label: 'Task list', syntax: '- [ ]', words: ['todo', 'checkbox', 'checklist', 'tasks'] },
  { id: 'quote', label: 'Quote', syntax: '>', words: ['blockquote', 'citation'] },
  { id: 'callout', label: 'Callout', syntax: '> [!note]', words: ['note', 'tip', 'warning', 'info', 'admonition'] },
  { id: 'code', label: 'Code block', syntax: '```', words: ['pre', 'fence', 'snippet'] },
  { id: 'table', label: 'Table', syntax: '| |', words: ['grid', 'columns', 'rows'] },
  { id: 'flowchart', label: 'Flowchart', syntax: '```mermaid', words: ['mermaid', 'diagram', 'chart', 'graph'] },
  { id: 'math', label: 'Math', syntax: '!( )', words: ['calculation', 'formula', 'sum', 'equation'] },
  { id: 'variable', label: 'Variable', syntax: '@name = 1', words: ['var', 'value', 'number'] },
  { id: 'divider', label: 'Divider', syntax: '---', words: ['hr', 'rule', 'separator', 'line'] },
  { id: 'link', label: 'Link', syntax: '[text](url)', words: ['url', 'web', 'address'] },
  { id: 'picture', label: 'Picture', syntax: '![ ]( )', words: ['image', 'photo', 'screenshot', 'upload'] },
];

/** The blocks for what's typed after the slash: names starting with it first, then a word in a name, then other words. */
export function findBlocks(query: string): Block[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...BLOCKS];
  const rank = (b: Block) => {
    const label = b.label.toLowerCase();
    if (label.startsWith(q)) return 0;
    if (label.split(/\s+/).some((w) => w.startsWith(q))) return 1;
    if (b.words.some((w) => w.startsWith(q))) return 2;
    return label.includes(q) ? 3 : -1;
  };
  return BLOCKS.map((b) => ({ b, r: rank(b) }))
    .filter((x) => x.r >= 0)
    .toSorted((x, y) => x.r - y.r)
    .map((x) => x.b);
}

/** Written where the slash was, inside the line. */
const INLINE = new Set<BlockId>(['math', 'link', 'picture']);

/** A line's own kind of block: it takes the line's words after it. */
const LINE_MARKS: Partial<Record<BlockId, string>> = { h1: '# ', h2: '## ', h3: '### ', bullet: '- ', number: '1. ', task: '- [ ] ', quote: '> ' };

/** A block's text, and the selection in it: what comes before, what's selected (often nothing: a cursor), and after. */
type Fill = [before: string, selected: string, after: string];

function fill(id: BlockId, chart: string): Fill {
  switch (id) {
    case 'callout':
      return ['> [!note]\n> ', '', ''];
    case 'code':
      return ['```\n', '', '\n```'];
    case 'table':
      return ['| ', 'Column 1', ' | Column 2 |\n| --- | --- |\n|  |  |'];
    case 'flowchart':
      return ['```mermaid\n' + chart, '', '\n```'];
    case 'math':
      return ['!(', '', ')'];
    case 'variable':
      return ['@', 'name', ' = 1'];
    case 'divider':
      return ['---\n', '', ''];
    case 'link':
      return ['[', 'link text', '](url)'];
    case 'picture':
      return ['', '', ''];
    default:
      return [LINE_MARKS[id]!, '', ''];
  }
}

/** A bare line mark before the slash: a list item, heading or quote with nothing in it yet. */
const BARE_MARK = /^[ \t]*(?:[-*+](?:[ \t]+\[[ xX]\])?|\d{1,9}[.)]|#{1,6}|>)[ \t]*$/;

/**
 * The note with block `id` written for the `/query` at `from..to`. On a line of its own (or after a bare list or heading
 * mark) the block takes the line; after other words it goes on the next line, except links and math, written in place.
 * Blank lines go where Markdown needs them: before a divider or a table, and after a table. `chart` fills a flowchart.
 */
export function insertBlock(md: string, from: number, to: number, id: BlockId, chart = 'flowchart LR\n    A --> B'): { md: string; anchor: number; head: number } {
  const lineFrom = md.lastIndexOf('\n', from - 1) + 1;
  const eol = md.indexOf('\n', to);
  const lineTo = eol < 0 ? md.length : eol;
  const before = md.slice(lineFrom, from);
  const after = md.slice(to, lineTo);
  const [pre, selected, post] = fill(id, chart);
  const text = pre + selected + post;
  const [anchor, head] = [pre.length, pre.length + selected.length];
  const put = (start: number, end: number, lead: string, body: string, trail: string, a: number, h: number) => ({
    md: md.slice(0, start) + lead + body + trail + md.slice(end),
    anchor: start + lead.length + a,
    head: start + lead.length + h,
  });
  if (INLINE.has(id)) return put(from, to, '', text, '', anchor, head);
  const blank = id === 'divider' || id === 'table';
  const lineMark = LINE_MARKS[id] !== undefined;
  if (!before.trim() || BARE_MARK.test(before)) {
    const indent = /^[ \t]*/.exec(before)![0];
    const above = lineFrom > 0 ? md.slice(md.lastIndexOf('\n', lineFrom - 2) + 1, lineFrom - 1) : '';
    const lead = indent + (blank && above.trim() ? '\n' : '');
    const words = after.replace(/^[ \t]+/, '');
    if (lineMark) return put(lineFrom, lineTo, lead, text, words, anchor, head);
    const below = md.slice(lineTo + 1, md.indexOf('\n', lineTo + 1) < 0 ? md.length : md.indexOf('\n', lineTo + 1));
    const trail = (words ? `\n${words}` : '') + (id === 'table' && lineTo < md.length && below.trim() ? '\n' : '');
    return put(lineFrom, lineTo, lead, text, trail, anchor, head);
  }
  // After words: the block goes on a line of its own below them, the words after the slash staying where they were
  const kept = before.replace(/[ \t]+$/, '') + after;
  const start = lineFrom + kept.length;
  const lead = blank ? '\n\n' : '\n';
  return {
    md: md.slice(0, lineFrom) + kept + lead + text + md.slice(lineTo),
    anchor: start + lead.length + anchor,
    head: start + lead.length + head,
  };
}
