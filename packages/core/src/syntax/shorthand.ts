// `{ a -> b, b -> c }` diagram shorthand → Mermaid `graph LR`. Port of Weave's mermaidFromShorthand.

/** Each distinct label gets an id `n0, n1…` with a quoted label; chains expand to consecutive edges. */
export function mermaidFromShorthand(body: string): string {
  const parts = body
    .split(/[,\n]/)
    .map((p) => p.trim())
    .filter(Boolean);
  const ids = new Map<string, string>();
  const id = (label: string) => {
    let v = ids.get(label);
    if (!v) {
      v = `n${ids.size}`;
      ids.set(label, v);
    }
    return v;
  };
  const edges: string[] = [];
  for (const part of parts) {
    const nodes = part
      .split('->')
      .map((n) => n.trim())
      .filter(Boolean);
    if (nodes.length === 1) id(nodes[0]!);
    for (let k = 0; k < nodes.length - 1; k++) edges.push(`${id(nodes[k]!)} --> ${id(nodes[k + 1]!)}`);
  }
  const lines = ['graph LR'];
  for (const [label, v] of ids) lines.push(`${v}["${label.replaceAll('"', "'")}"]`);
  return [...lines, ...edges].join('\n');
}

export interface ShorthandBlock {
  /** First and last line index of the block (inclusive). */
  start: number;
  end: number;
  body: string;
}

const FENCE = /^\s*(```|~~~)/;

/**
 * Finds shorthand blocks: a line starting with `{`, through the first line ending with `}`,
 * with at least one `->` inside. Fenced code is skipped. Single- or multi-line.
 */
export function findShorthandBlocks(lines: readonly string[]): ShorthandBlock[] {
  const out: ShorthandBlock[] = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !line.trim().startsWith('{')) continue;
    for (let j = i; j < lines.length; j++) {
      if (j > i && FENCE.test(lines[j]!)) break;
      if (!lines[j]!.trim().endsWith('}')) continue;
      const joined = lines.slice(i, j + 1).join('\n').trim();
      const body = joined.slice(1, -1);
      if (body.includes('->')) {
        out.push({ start: i, end: j, body });
        i = j;
      }
      break;
    }
  }
  return out;
}

export interface DiagramBlock {
  kind: 'mermaid' | 'shorthand';
  /** First and last line of the block in the page (inclusive; fences included). An unclosed fence runs to the page's end,
   *  as Markdown draws it: `end` is then the page's line count. */
  start: number;
  end: number;
  /** Mermaid code, or the shorthand between the braces. */
  body: string;
}

const MERMAID_OPEN = /^\s*(```|~~~)\s*mermaid\s*$/i;

/** Top-level Mermaid fences and shorthand blocks, in document order. */
export function findDiagramBlocks(page: string): DiagramBlock[] {
  const lines = page.split('\n');
  const out: DiagramBlock[] = [];
  const short = findShorthandBlocks(lines);
  let s = 0;
  for (let i = 0; i < lines.length; i++) {
    const sh = short[s];
    if (sh && sh.start === i) {
      out.push({ kind: 'shorthand', start: sh.start, end: sh.end, body: sh.body });
      i = sh.end;
      s++;
      continue;
    }
    if (!FENCE.test(lines[i]!)) continue;
    const fence = FENCE.exec(lines[i]!)![1]!;
    let j = i + 1;
    while (j < lines.length && !(lines[j]!.trim().startsWith(fence) && lines[j]!.trim().replace(/[`~]/g, '') === '')) j++;
    if (MERMAID_OPEN.test(lines[i]!)) out.push({ kind: 'mermaid', start: i, end: j, body: lines.slice(i + 1, j).join('\n') });
    i = j;
  }
  return out;
}
