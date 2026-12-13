// The view of list_milestones: each milestone as a bar from start to due, filled by its done items, with today's line.

import type { Milestone } from '@lanka/core';
import { connect, dataOf, errorOf } from './host.ts';
import { DAY, applyContext, day, el, message, shortDate, show, today } from './ui.ts';

const root = document.getElementById('root')!;

function listOf(data: unknown): Milestone[] | undefined {
  const l = Array.isArray(data) ? data : (data as { milestones?: unknown } | undefined)?.milestones;
  return Array.isArray(l) ? (l as Milestone[]) : undefined;
}

function when(m: Milestone): string {
  if (m.state === 'closed') return m.shipped ? `Shipped ${m.shipped.tag}` : 'Closed';
  if (m.daysLeft === undefined) return 'No date';
  if (m.daysLeft < 0) return `${-m.daysLeft} d late`;
  return m.daysLeft === 0 ? 'Due today' : `${m.daysLeft} d left`;
}

function render(list: Milestone[]): void {
  const reload = el('button', 'btn', 'Refresh');
  reload.onclick = async () => {
    reload.disabled = true;
    const r = await host.call('list_milestones', host.input).catch(() => undefined);
    const fresh = r && !errorOf(r) ? listOf(dataOf(r)) : undefined;
    if (fresh) render(fresh);
    else { reload.disabled = false; reload.textContent = 'Retry refresh'; }
  };
  if (!list.length) return show(root, message('This project has no milestones yet.'), reload);
  const now = today();
  const dated = list.flatMap((m) => [day(m.start), day(m.due)]).filter((t): t is number => t !== undefined);
  const from = Math.min(now, ...dated) - 3 * DAY;
  const to = Math.max(now, ...dated) + 3 * DAY;
  const at = (t: number) => `${(((t - from) / (to - from)) * 100).toFixed(2)}%`;
  const rows = list.map((m) => {
    const p = m.progress;
    const pct = p.items ? Math.round((p.done / p.items) * 100) : 0;
    const start = day(m.start) ?? day(m.due);
    const due = day(m.due) ?? start;
    const late = m.state !== 'closed' && (m.daysLeft ?? 0) < 0;
    const track = el('div', 'track');
    if (start !== undefined && due !== undefined) {
      const bar = el('div', 'span', el('i'));
      bar.style.left = at(Math.min(start, due));
      bar.style.width = `max(8px, ${(((Math.max(due, start) - Math.min(start, due) + DAY) / (to - from)) * 100).toFixed(2)}%)`;
      (bar.firstChild as HTMLElement).style.width = `${pct}%`;
      bar.title = `${m.start ? shortDate(day(m.start)!) : '…'} – ${m.due ? shortDate(day(m.due)!) : '…'}`;
      track.append(bar);
    }
    const counts = [`${p.done}/${p.items} done`, p.inProgress && `${p.inProgress} in progress`, p.late && `${p.late} late`, p.blocked && `${p.blocked} blocked`].filter(Boolean).join(' · ');
    return el(
      'li',
      `row is-${m.state}${late ? ' is-late' : ''}`,
      el('div', 'name', el('strong', '', m.name), m.goal ? el('span', 'sub', m.goal) : undefined),
      track,
      el('div', 'right', el('span', late ? 'late-text' : '', when(m)), el('span', 'sub', counts)),
    );
  });
  const line = el('div', 'today', el('b', '', 'Today'));
  const lane = el('div', 'lane');
  lane.style.setProperty('--today', at(now));
  lane.append(line);
  const open = list.filter((m) => m.state !== 'closed').length;
  show(root, el('header', 'head', el('span', '', `${list.length} milestone${list.length === 1 ? '' : 's'}, ${open} open`), el('span', '', shortDate(now)), reload), el('div', 'rows', lane, el('ul', 'list', ...rows)));
}

applyContext({});
const host = connect('lanka-milestones', {
  context: applyContext,
  result: (r) => {
    const err = errorOf(r);
    if (err) return show(root, message(err, 'error'));
    const list = listOf(dataOf(r));
    if (!list) return show(root, message('Lanka sent no milestones.', 'error'));
    render(list);
  },
});
