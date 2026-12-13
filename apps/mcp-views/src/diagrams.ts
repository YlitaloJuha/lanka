// Lanka's own diagram drawing in a view: flowcharts (Ordered layout) and sequence diagrams from the web app's SVG
// builders, other Mermaid types as code. Nothing is fetched: icons and pictures a diagram names are left out.

import { diagramModel, drawnDiagram, flowchartProblem, orderedLayout, type DiagramBlock } from '@lanka/core';
import { flowMeasure, flowSvg } from '../../web/src/markdown/flowSvg.ts';
import { renderSequence } from '../../web/src/markdown/sequenceSvg.ts';
import { el } from './ui.ts';

let n = 0;

/** Puts the drawn SVG in, without anything that would load (pictures). */
function place(box: HTMLElement, svg: string): void {
  const t = document.createElement('template');
  t.innerHTML = svg;
  for (const x of t.content.querySelectorAll('image, use[href^="http"], foreignObject img')) x.remove();
  box.replaceChildren(t.content);
}

function paint(box: HTMLElement, states: Map<string, { state?: string; late?: boolean }> | undefined): void {
  for (const [id, s] of states ?? []) {
    const g = box.querySelector(`g[data-flow-node="${CSS.escape(id)}"]`);
    if (!g || !s.state) continue;
    g.classList.add('lk-state', `is-${s.state}`);
    if (s.late) g.classList.add('is-late');
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = `${s.state.replace('-', ' ')}${s.late ? ', late' : ''}`;
    g.prepend(title);
  }
}

const code = (body: string, problem?: string) => el('div', 'diagram-code', problem ? el('p', 'error', problem) : undefined, el('pre', '', el('code', '', body)));

/** A diagram block drawn, or its code when Lanka doesn't draw that kind. */
export function drawDiagram(block: DiagramBlock, states?: Map<string, { state?: string; late?: boolean }>): HTMLElement {
  const id = `lkv-${++n}`;
  const box = el('div', 'mermaid');
  const wrap = el('div', 'diagram', box);
  const kind = block.kind === 'shorthand' ? 'flowchart' : drawnDiagram(block.body);
  if (kind === 'flowchart') {
    const model = diagramModel(block);
    if (!model) return code(block.body, flowchartProblem(block.body) ?? 'This flowchart can’t be read');
    // Measuring needs the page: draw once the box is in it
    queueMicrotask(() => {
      try {
        place(box, flowSvg(model, orderedLayout(model, flowMeasure, { curves: true }), id));
        paint(box, states);
      } catch (e) {
        wrap.replaceWith(code(block.body, e instanceof Error ? e.message : String(e)));
      }
    });
    return wrap;
  }
  if (kind === 'sequence') {
    renderSequence(block.body, id).then(
      (svg) => place(box, svg),
      (e: unknown) => wrap.replaceWith(code(block.body, e instanceof Error ? e.message : String(e))),
    );
    return wrap;
  }
  return code(block.body);
}
