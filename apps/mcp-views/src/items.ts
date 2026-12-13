// The view of list_items: a board with a column per state. A card moves (drag, or its State menu) through set_item,
// as the AI's agent; a read-only token or a card on a canvas the person only reads gets no controls.

import type { TrackedItem } from '@lanka/core';
import { connect, dataOf, errorOf, type Host } from './host.ts';
import { STATES, STATE_LABEL, applyContext, day, el, isState, message, shortDate, show, type State } from './ui.ts';

interface Board {
  items: TrackedItem[];
  canChange: boolean;
  actor: string;
}

const root = document.getElementById('root')!;
let board: Board | undefined;
let host: Host | undefined;
let query = '';
let note = '';
let pending = 0;
let refresh: ReturnType<typeof setTimeout> | undefined;

function boardOf(data: unknown): Board | undefined {
  if (Array.isArray(data)) return { items: data as TrackedItem[], canChange: false, actor: 'your AI' };
  const d = data as Partial<Board> | undefined;
  if (!d || !Array.isArray(d.items)) return undefined;
  return { items: d.items, canChange: d.canChange === true, actor: typeof d.actor === 'string' && d.actor ? d.actor : 'your AI' };
}

const stateOf = (i: TrackedItem): State => (isState(i.state) ? i.state : 'not-planned');
const idOf = (i: TrackedItem) => `${i.canvasId}/${i.nodeId}/${i.key}`;
const canMove = (i: TrackedItem) => !!board?.canChange && !i.readOnly;

function matches(i: TrackedItem): boolean {
  if (!query) return true;
  const hay = [i.label, i.canvasTitle, i.owner?.name, ...(i.labels ?? []), i.priority].join(' ').toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((w) => hay.includes(w));
}

/** Moves a card, then asks Lanka; a refused change moves it back and says why. */
async function move(item: TrackedItem, to: State): Promise<void> {
  if (!host || !board || stateOf(item) === to) return;
  const was = item.state;
  item.state = to;
  note = '';
  pending++;
  render();
  try {
    const args: Record<string, unknown> = { canvasId: item.canvasId, noteId: item.nodeId, state: to };
    if (item.kind === 'shape' && item.key) args.shape = item.key;
    const r = await host.call('set_item', args);
    const err = errorOf(r);
    if (err) throw new Error(err);
    note = `${item.label}: ${STATE_LABEL[to]}, changed by ${board.actor} on your behalf.`;
  } catch (e) {
    item.state = was;
    note = `Couldn’t change “${item.label}”: ${e instanceof Error ? e.message : String(e)}`;
  } finally {
    pending--;
    render();
    scheduleRefresh();
  }
}

/** One list_items once the moves settle, so a run of drags costs one call. */
function scheduleRefresh(manual = false): void {
  clearTimeout(refresh);
  refresh = setTimeout(async () => {
    if (pending || !host) return;
    const r = await host.call('list_items', host.input).catch(() => undefined);
    const b = r && !errorOf(r) ? boardOf(dataOf(r)) : undefined;
    if (pending) return;
    if (b) board = b;
    if (manual) note = b ? 'Board refreshed.' : 'Could not refresh the board.';
    if (b || manual) render();
  }, manual ? 0 : 800);
}

function card(i: TrackedItem): HTMLElement {
  const due = day(i.due);
  const meta = el(
    'div',
    'meta',
    i.owner ? el('span', 'owner', i.owner.name) : undefined,
    due !== undefined ? el('span', i.late ? 'due is-late' : 'due', i.late ? `Late · ${shortDate(due)}` : shortDate(due)) : undefined,
    i.priority ? el('span', `prio is-${i.priority}`, i.priority.replace('-', ' ')) : undefined,
    i.blocked ? el('span', 'blocked', 'Blocked') : undefined,
    i.children ? el('span', '', `${i.children.done}/${i.children.total} done`) : undefined,
  );
  const labels = i.labels?.length ? el('div', 'labels', ...i.labels.map((l) => el('span', 'label', l))) : undefined;
  const c = el('li', `card${i.late ? ' is-late' : ''}`, el('div', 'title', i.label || '(untitled)'), el('div', 'where', i.canvasTitle), meta, labels);
  c.dataset.item = idOf(i);
  if (canMove(i)) {
    c.draggable = true;
    c.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData('text/plain', idOf(i));
      c.classList.add('is-dragging');
    });
    c.addEventListener('dragend', () => c.classList.remove('is-dragging'));
    const pick = el('select', 'state-pick', ...STATES.map((s) => Object.assign(el('option', '', STATE_LABEL[s]), { value: s, selected: s === stateOf(i) })));
    pick.setAttribute('aria-label', `State of ${i.label}`);
    pick.addEventListener('change', () => void move(i, pick.value as State));
    c.append(pick);
  }
  return c;
}

function render(): void {
  if (!board) return;
  const shown = board.items.filter(matches);
  const columns = STATES.map((s) => {
    const mine = shown.filter((i) => stateOf(i) === s);
    const list = el('ul', 'cards', ...mine.map(card));
    const col = el('section', `column is-${s}`, el('h2', '', el('span', `dot is-${s}`), STATE_LABEL[s], el('span', 'count', String(mine.length))), list);
    col.setAttribute('aria-label', STATE_LABEL[s]);
    col.dataset.state = s;
    if (board!.canChange) {
      col.addEventListener('dragover', (e) => {
        e.preventDefault();
        col.classList.add('is-over');
      });
      col.addEventListener('dragleave', () => col.classList.remove('is-over'));
      col.addEventListener('drop', (e) => {
        e.preventDefault();
        col.classList.remove('is-over');
        const item = board?.items.find((i) => idOf(i) === e.dataTransfer?.getData('text/plain'));
        if (item && canMove(item)) void move(item, s);
      });
    }
    return col;
  });
  const search = el('input', 'filter');
  Object.assign(search, { type: 'search', placeholder: 'Filter', value: query });
  search.setAttribute('aria-label', 'Filter items');
  search.addEventListener('input', () => {
    query = search.value;
    render();
    const again = root.querySelector<HTMLInputElement>('input.filter');
    again?.focus();
    again?.setSelectionRange(query.length, query.length);
  });
  const head = el('header', 'head', el('span', '', `${board.items.length} item${board.items.length === 1 ? '' : 's'}`), search);
  const reload = el('button', 'btn', 'Refresh');
  reload.disabled = pending > 0;
  reload.onclick = () => { reload.disabled = true; scheduleRefresh(true); };
  head.append(reload);
  const foot = board.canChange ? `Changes here are made by ${board.actor} on your behalf.` : 'Read only: this token can’t change items.';
  show(root, head, board.items.length ? el('div', 'board', ...columns) : message('No items match.'), note && el('p', 'note', note), el('p', 'foot', foot));
}

applyContext({});
host = connect('lanka-items', {
  context: applyContext,
  result: (r) => {
    const err = errorOf(r);
    if (err) return show(root, message(err, 'error'));
    board = boardOf(dataOf(r));
    if (!board) return show(root, message('Lanka sent no items.', 'error'));
    render();
  },
});
