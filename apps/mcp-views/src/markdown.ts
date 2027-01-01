// A note's Markdown as DOM for the canvas view: headings, paragraphs, lists, quotes, code, tables as text, rules,
// and Lanka's own diagrams. Built with text nodes only: raw HTML in a note shows as text, links go through the host,
// pictures show as their words.

import { findDiagramBlocks, splitPages } from '@lanka/core';
import { drawDiagram } from './diagrams.ts';
import { el } from './ui.ts';

type Open = (url: string) => void;

/** Links the host may open: the web and mail, nothing that runs. */
const SAFE_LINK = /^(https?:|mailto:)/i;

const INLINE = /(`+)([^`]+?)\1|\*\*(.+?)\*\*|__(.+?)__|~~(.+?)~~|\*([^*\s][^*]*?)\*|(?<![\w])_([^_\s][^_]*?)_(?![\w])|!\[([^\]]*)\]\([^)]*\)|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

/** Inline Markdown as nodes. */
export function inline(text: string, open: Open): Node[] {
  const out: Node[] = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push(document.createTextNode(text.slice(at, m.index)));
    at = m.index + m[0].length;
    if (m[2] !== undefined) out.push(el('code', '', m[2]));
    else if (m[3] ?? m[4]) out.push(el('strong', '', ...inline((m[3] ?? m[4])!, open)));
    else if (m[5] !== undefined) out.push(el('s', '', ...inline(m[5], open)));
    else if (m[6] ?? m[7]) out.push(el('em', '', ...inline((m[6] ?? m[7])!, open)));
    else if (m[8] !== undefined) out.push(el('span', 'picture', `[picture${m[8] ? `: ${m[8]}` : ''}]`));
    else if (m[9] !== undefined) {
      const url = m[10]!;
      const a = el('a', '', ...inline(m[9], open));
      if (SAFE_LINK.test(url)) {
        a.href = url;
        a.title = url;
        a.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          open(url);
        });
      } else a.className = 'is-dead';
      out.push(a);
    }
  }
  if (at < text.length) out.push(document.createTextNode(text.slice(at)));
  return out;
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?(.*)$/;
const FENCE = /^\s*(```|~~~)\s*([\w-]*)/;

/** Markdown blocks of a page without its diagrams. */
function blocks(lines: string[], open: Open): Node[] {
  const out: Node[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(el('p', '', ...inline(para.join(' '), open)));
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i]!.trim().startsWith(fence[1]!); i++) body.push(lines[i]!);
      out.push(el('pre', '', el('code', '', body.join('\n'))));
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed || (trimmed.length >= 7 && trimmed.startsWith('<!--') && trimmed.endsWith('-->'))) {
      flush();
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      flush();
      out.push(el(`h${Math.min(6, h[1]!.length + 2)}` as 'h3', '', ...inline(h[2]!, open)));
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      out.push(el('hr'));
      continue;
    }
    if (BULLET.test(line)) {
      flush();
      const ordered = /^\s*\d/.test(line);
      const list = el(ordered ? 'ol' : 'ul');
      for (; i < lines.length && BULLET.test(lines[i]!); i++) {
        const b = BULLET.exec(lines[i]!)!;
        const li = el('li', b[1] ? 'task' : '', b[1] ? el('span', 'check', /x/i.test(b[1]) ? '☑ ' : '☐ ') : undefined, ...inline(b[2]!, open));
        if (/^\s{2,}/.test(lines[i]!)) li.classList.add('is-nested');
        list.append(li);
      }
      i--;
      out.push(list);
      continue;
    }
    if (/^\s*>/.test(line)) {
      flush();
      const quote: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]!); i++) quote.push(lines[i]!.replace(/^\s*>\s?/, ''));
      i--;
      out.push(el('blockquote', '', ...blocks(quote, open)));
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flush();
      const rows: string[][] = [];
      for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]!); i++) {
        if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[i]!)) rows.push(lines[i]!.trim().slice(1, -1).split('|').map((c) => c.trim()));
      }
      i--;
      out.push(el('table', '', el('tbody', '', ...rows.map((r, n) => el('tr', '', ...r.map((c) => el(n ? 'td' : 'th', '', ...inline(c, open))))))));
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return out;
}

/** Shapes' states by diagram number (1-based, over the note's pages, as Lanka counts them) and Mermaid id. */
export type ShapeStates = Map<number, Map<string, { state?: string; late?: boolean }>>;

/** A note's text as DOM: every page, its diagrams drawn by Lanka where Lanka draws them. */
export function renderNote(text: string, open: Open, shapes: ShapeStates = new Map()): HTMLElement {
  const md = el('div', 'md');
  let diagram = 0;
  splitPages(text).forEach((page, p) => {
    if (p > 0) md.append(el('hr', 'page'));
    const lines = page.split('\n');
    let at = 0;
    for (const b of findDiagramBlocks(page)) {
      diagram++;
      md.append(...blocks(lines.slice(at, b.start), open));
      md.append(drawDiagram(b, shapes.get(diagram)));
      at = b.end + 1;
    }
    md.append(...blocks(lines.slice(at), open));
  });
  return md;
}
