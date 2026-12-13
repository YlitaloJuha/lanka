// The view of read_canvas: the canvas's notes at their places, Markdown and diagrams drawn, item states on notes and
// shapes. Pan by dragging, zoom with the buttons or a pinch; a note opens whole on click (its text fetched through
// read_canvas noteIds when the result left it out to stay small).

import type { V1Canvas, V1Item, V1Note } from '@lanka/core';
import { connect, dataOf, errorOf, type Host } from './host.ts';
import { renderNote, type ShapeStates } from './markdown.ts';
import { applyContext, badge, day, el, message, shortDate, show } from './ui.ts';

type Note = V1Note & { textLeft?: true };
type Canvas = Omit<V1Canvas, 'notes'> & { notes: Note[]; textLeft?: number };

const root = document.getElementById('root')!;
let host: Host | undefined;
let canvas: Canvas | undefined;
let view = { x: 0, y: 0, k: 1 };
let world: HTMLElement | undefined;
let port: HTMLElement | undefined;

const open = (url: string) => host?.openLink(url);

function shapesOf(n: Note): ShapeStates {
  const m: ShapeStates = new Map();
  for (const s of n.shapes ?? []) {
    if (!m.has(s.diagram)) m.set(s.diagram, new Map());
    m.get(s.diagram)!.set(s.id, { state: s.state, late: s.late });
  }
  return m;
}

function facts(n: Note): HTMLElement {
  const due = day(n.due);
  return el(
    'div',
    'facts',
    badge(n.state, n.late),
    n.owner ? el('span', 'owner', n.owner.name) : undefined,
    due !== undefined ? el('span', n.late ? 'due is-late' : 'due', `Due ${shortDate(due)}`) : undefined,
    n.shapes?.length ? el('span', 'sub', `${n.shapes.length} tracked shape${n.shapes.length === 1 ? '' : 's'}`) : undefined,
  );
}

function noteBox(n: Note): HTMLElement {
  const body = n.textLeft ? message('Open to load this note.', 'empty') : renderNote(n.text ?? '', open, shapesOf(n));
  const title = n.textLeft ? el('h2', '', n.title || 'Untitled') : undefined;
  const known = facts(n);
  const head = title || known.childNodes.length ? el('header', '', title, known) : undefined;
  const box = el('article', `note${n.state ? ` is-${n.state}` : ''}${n.late ? ' is-late' : ''}`, head, el('div', 'body', body));
  Object.assign(box.style, { left: `${n.x}px`, top: `${n.y}px`, width: `${n.w}px`, height: `${Math.max(60, n.h)}px` });
  box.tabIndex = 0;
  box.dataset.note = n.id;
  box.setAttribute('aria-label', n.title || 'Note');
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void expand(n);
  });
  return box;
}

function itemBox(i: V1Item): HTMLElement {
  const box = el('div', `card is-${i.kind}`, el('span', 'sub', i.kind === 'canvas' ? 'Canvas' : 'File'), el('strong', '', i.name), badge(i.state, i.late));
  Object.assign(box.style, { left: `${i.x}px`, top: `${i.y}px`, width: `${i.w}px` });
  return box;
}

/** A note whole, over the canvas; Esc or Close goes back. */
async function expand(n: Note): Promise<void> {
  const close = el('button', 'btn', 'Close');
  const content = el('div', 'detail-body', n.textLeft ? message('Loading…') : renderNote(n.text ?? '', open, shapesOf(n)));
  const panel = el('div', 'detail', el('header', '', el('h2', '', n.title || 'Untitled'), close), facts(n), content);
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', n.title || 'Note');
  const done = () => {
    panel.remove();
    root.querySelector<HTMLElement>(`[data-note="${CSS.escape(n.id)}"]`)?.focus();
  };
  close.addEventListener('click', done);
  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') done();
  });
  root.append(panel);
  close.focus();
  if (!n.textLeft || !host || !canvas) return;
  const r = await host.call('read_canvas', { canvasId: canvas.id, noteIds: [n.id] }).catch((e: unknown) => ({ isError: true, content: [{ type: 'text', text: String(e) }] }));
  const got = (dataOf(r) as Canvas | undefined)?.notes?.find((x) => x.id === n.id);
  if (errorOf(r) || !got || got.text === undefined) return content.replaceChildren(message(errorOf(r) ?? 'Lanka didn’t send this note.', 'error'));
  Object.assign(n, got, { textLeft: undefined });
  content.replaceChildren(renderNote(got.text, open, shapesOf(n)));
  root.querySelector(`[data-note="${CSS.escape(n.id)}"]`)?.replaceWith(noteBox(n));
}

function place(): void {
  if (world) world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
}

function bounds(c: Canvas) {
  const boxes = [...c.notes.map((n) => ({ x: n.x, y: n.y, w: n.w, h: Math.max(60, n.h) })), ...c.items.map((i) => ({ x: i.x, y: i.y, w: i.w, h: 60 })), ...c.groups.flatMap((g) => (g.box ? [g.box] : []))];
  if (!boxes.length) return { x: 0, y: 0, w: 1, h: 1 };
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

function fit(): void {
  if (!canvas || !port) return;
  const b = bounds(canvas);
  port.style.height = `${Math.round(Math.min(520, Math.max(240, b.h + 32)))}px`;
  const pw = port.clientWidth || 600;
  const ph = port.clientHeight || 480;
  const k = Math.min(1, (pw - 32) / b.w, (ph - 32) / b.h);
  view = { k, x: (pw - b.w * k) / 2 - b.x * k, y: 16 - b.y * k };
  place();
}

function zoom(by: number, cx?: number, cy?: number): void {
  if (!port) return;
  const k = Math.min(2, Math.max(0.1, view.k * by));
  const px = cx ?? port.clientWidth / 2;
  const py = cy ?? port.clientHeight / 2;
  view = { k, x: px - ((px - view.x) * k) / view.k, y: py - ((py - view.y) * k) / view.k };
  place();
}

function pannable(p: HTMLElement): void {
  let start: { x: number; y: number; vx: number; vy: number; moved: boolean } | undefined;
  p.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('a, button')) return;
    start = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
  });
  p.addEventListener('pointermove', (e) => {
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (!start.moved && Math.hypot(dx, dy) < 4) return;
    if (!start.moved) p.setPointerCapture(e.pointerId);
    start.moved = true;
    view = { ...view, x: start.vx + dx, y: start.vy + dy };
    place();
  });
  p.addEventListener('pointerup', (e) => {
    const was = start;
    start = undefined;
    if (was?.moved) return;
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-note]')?.dataset.note;
    const n = id ? canvas?.notes.find((x) => x.id === id) : undefined;
    if (n) void expand(n);
  });
  p.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const r = p.getBoundingClientRect();
        zoom(Math.exp(-e.deltaY / 300), e.clientX - r.left, e.clientY - r.top);
      } else {
        view = { ...view, x: view.x - e.deltaX, y: view.y - e.deltaY };
        place();
      }
    },
    { passive: false },
  );
}

function render(c: Canvas): void {
  const previous = canvas?.id === c.id ? canvas : undefined;
  canvas = c;
  const button = (label: string, text: string, act: () => void) => {
    const b = el('button', 'btn icon', text);
    b.setAttribute('aria-label', label);
    b.title = label;
    b.addEventListener('click', act);
    return b;
  };
  world = el(
    'div',
    'world',
    ...c.groups.flatMap((g) => {
      if (!g.box) return [];
      const f = el('div', 'group', el('span', '', g.title));
      Object.assign(f.style, { left: `${g.box.x}px`, top: `${g.box.y}px`, width: `${g.box.w}px`, height: `${g.box.h}px` });
      return [f];
    }),
    ...c.notes.map(noteBox),
    ...c.items.map(itemBox),
  );
  const changes = el('div', 'canvas-delta');
  changes.setAttribute('role', 'status');
  if (previous) {
    const old = new Map(previous.notes.map((n) => [n.id, n]));
    let added = 0, edited = 0;
    for (const n of c.notes) {
      const was = old.get(n.id);
      old.delete(n.id);
      if (was && was.version === n.version && was.x === n.x && was.y === n.y && was.w === n.w) continue;
      const box = world.querySelector<HTMLElement>(`[data-note="${CSS.escape(n.id)}"]`)!;
      box.classList.add(was ? 'changed' : 'added');
      box.setAttribute('aria-label', (was ? 'Edited ' : 'Added ') + (n.title || 'note'));
      if (was) edited++; else added++;
    }
    changes.append(`${added} added · ${edited} edited · ${old.size} removed`);
    for (const n of old.values()) changes.append(el('del', '', n.title || n.text?.split('\n')[0] || 'Untitled'));
  }
  port = el('div', 'port', world);
  port.setAttribute('aria-label', `Canvas ${c.title}`);
  pannable(port);
  const tools = el('div', 'tools', button('Zoom out', '−', () => zoom(1 / 1.25)), button('Zoom in', '+', () => zoom(1.25)), button('Fit', 'Fit', fit));
  const refresh = button('Refresh', 'Refresh', async () => {
    if (!host) return;
    refresh.disabled = true;
    try {
      const r = await host.call('read_canvas', { ...host.input, canvasId: c.id });
      const next = canvasOf(dataOf(r));
      if (!next) throw new Error(errorOf(r) || 'Could not refresh the canvas.');
      if (canvas === c) render(next);
    } catch (e) {
      changes.textContent = e instanceof Error ? e.message : 'Could not refresh the canvas.';
      refresh.disabled = false;
    }
  });
  refresh.classList.remove('icon');
  tools.append(refresh);
  const count = `${c.notes.length} note${c.notes.length === 1 ? '' : 's'}${c.role === 'viewer' ? ' · read only' : ''}`;
  show(
    root,
    el('header', 'head', el('strong', '', c.title), el('span', 'sub', count), tools),
    changes,
    c.notes.length || c.items.length ? port : message('This canvas is empty.'),
    c.textLeft ? el('p', 'foot', `${c.textLeft} note${c.textLeft === 1 ? '' : 's'} load when opened, to keep this small.`) : undefined,
  );
  requestAnimationFrame(fit);
  setTimeout(fit, 50);
}

function canvasOf(d: unknown): Canvas | undefined {
  const c = d as Partial<Canvas> | undefined;
  if (!c || typeof c.id !== 'string' || !Array.isArray(c.notes)) return undefined;
  return { ...c, items: Array.isArray(c.items) ? c.items : [], groups: Array.isArray(c.groups) ? c.groups : [] } as Canvas;
}

applyContext({});
host = connect('lanka-canvas', {
  context: applyContext,
  result: (r) => {
    const err = errorOf(r);
    if (err) return show(root, message(err, 'error'));
    const c = canvasOf(dataOf(r));
    if (!c) return show(root, message('Lanka sent no canvas.', 'error'));
    render(c);
  },
});
