import { compareEdit, EDIT_LABEL, type AgentEdit, type CanvasChanges } from '@lanka/core';
import { renderNote } from './markdown.ts';
import { connect, dataOf, errorOf } from './host.ts';
import { applyContext, el, message, show } from './ui.ts';

const root = document.getElementById('root')!;
const host = connect('lanka-changes', {
  context: applyContext,
  result(r) {
    const err = errorOf(r);
    if (err) return show(root, message(err, 'error'));
    render(dataOf(r));
  },
});

function button(label: string, run: () => void) {
  const b = el('button', 'btn', label);
  b.onclick = run;
  return b;
}

function render(data: unknown) {
  const result = data as { edits?: AgentEdit[]; canvases?: CanvasChanges[]; scheme?: string; canvasId?: string };
  const scheme = result?.scheme === 'lanka-dev' ? 'lanka-dev' : 'lanka';
  const edits = result?.edits ?? [];
  const canvases = Array.isArray(data) ? data as CanvasChanges[] : result?.canvases ?? [];
  const open = (id: string, edit?: string) => host.openLink(`${scheme}://review/${encodeURIComponent(id)}${edit ? '/' + encodeURIComponent(edit) : ''}`);
  const body = el('section', 'review');
  const status = el('p', 'sub');
  status.setAttribute('role', 'status');
  const refresh = button(result?.canvasId ? 'Review canvas changes' : 'Refresh', async () => {
    refresh.disabled = true;
    try {
      const r = await host.call('list_changes', result?.canvasId ? { canvasId: result.canvasId } : Object.fromEntries(Object.entries(host.input).filter(([k]) => ['canvasId', 'projectId', 'since'].includes(k))));
      const err = errorOf(r);
      if (err) throw new Error(err);
      render(dataOf(r));
    } catch (e) {
      status.textContent = e instanceof Error ? e.message : 'Could not load changes.';
      refresh.disabled = false;
    }
  });
  const title = edits.length === 1 ? edits[0]!.actor : 'Review changes';
  show(root, el('header', 'head', el('strong', '', title), refresh), status, body);
  if (!edits.length && !canvases.length) body.append(message('No note changes to review.'));
  for (const canvas of canvases) {
    const group = el('section', 'review-summary', el('header', 'head', el('strong', '', canvas.canvasTitle), button('Open in Lanka', () => open(canvas.canvasId))));
    const list = canvas.changes;
    const counts = (kind: string) => list.filter((c) => c.kind === kind).length;
    const added = counts('new'), removed = counts('deleted');
    group.append(el('div', 'summary-counts', el('span', 'is-new', `+ ${added} added`), el('span', 'is-edited', `${list.length - added - removed} changed`), el('span', 'is-deleted', `− ${removed} removed`)));
    for (const change of list) {
      const edit = edits.find((e) => e.canvasId === canvas.canvasId && e.nodeId === change.nodeId);
      const row = el('div', 'change-row', el('strong', '', change.label), el('span', 'sub', change.summary || change.kind), el('span', 'sub', change.by.join(', ')));
      if (edit) row.append(button('Inspect', () => {
        const card = document.getElementById(edit.id) as HTMLDetailsElement | null;
        if (card) { card.open = true; card.querySelector('summary')?.focus(); }
      }));
      group.append(row);
    }
    body.append(group);
  }
  const sessions = new Map<string, AgentEdit[]>();
  for (const edit of edits) {
    const key = edit.actor + '/' + edit.session;
    if (!sessions.has(key)) sessions.set(key, []);
    sessions.get(key)!.push(edit);
  }
  for (const group of sessions.values()) {
    if (canvases.length) body.append(el('h3', '', group[0]!.actor + ' · ' + new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(group[0]!.at))));
    for (const edit of group) {
      const card = el('details', 'review-entry');
      card.id = edit.id;
      card.open = edits.length === 1;
      const diff = compareEdit(edit, (ref) => edit.refs?.[ref] ?? ref);
      const added = diff.lines.filter((l) => l.op === 'add').length;
      const summary = el('summary', '', el('span', 'is-' + edit.kind, EDIT_LABEL[edit.kind]), ' ', el('strong', '', edit.label || 'Untitled'));
      if (diff.lines.length) summary.append(el('span', 'sub', `  +${added} −${diff.lines.length - added}`));
      card.append(summary);
      if (edit.large) card.append(message('Open this large comparison in Lanka.'));
      for (const f of diff.fields) card.append(el('div', 'change-row', el('b', '', f.name), el('del', '', f.before), ' → ', el('ins', '', f.after)));
      for (const pair of diff.diagrams) {
        const pictures = el('div', 'comparisons');
        for (const [label, code] of [['Before', pair.before], ['After', pair.after]] as const) {
          if (!code) continue;
          const picture = el('section', '', el('b', 'sub', label), renderNote(code, (url) => host.openLink(url)));
          pictures.append(picture);
          queueMicrotask(() => {
            const ids = label === 'Before' ? pair.removed : [...pair.added, ...pair.changed];
            for (const id of ids) {
              const shape = picture.querySelector(`[data-flow-node="${CSS.escape(id)}"], [data-flow-group="${CSS.escape(id)}"]`);
              shape?.classList.add(label === 'Before' ? 'ar-removed' : pair.added.includes(id) ? 'ar-added' : 'ar-changed');
            }
          });
        }
        card.append(pictures);
      }
      const lines = el('div', 'review-lines', ...diff.lines.map((l) => el(l.op === 'add' ? 'ins' : 'del', '', (l.op === 'add' ? '+ ' : '− ') + l.text)));
      if (diff.diagrams.length) card.append(el('details', 'source', el('summary', '', 'Changed lines'), lines));
      else if (diff.lines.length) card.append(lines);
      const actions = el('footer', 'actions', button('Open in Lanka', () => open(edit.canvasId, edit.id)));
      const undo = button('Undo change', () => {
        const confirm = button('Confirm undo', async () => {
          confirm.disabled = true;
          cancel.disabled = true;
          try {
            const r = await host.call('undo_agent_edit', { canvasId: edit.canvasId, editId: edit.id });
            const err = errorOf(r);
            if (err) throw new Error(err);
            actions.replaceChildren(el('strong', '', 'Undone'), button('Open in Lanka', () => open(edit.canvasId, edit.id)));
          } catch (e) {
            actions.replaceChildren(message(e instanceof Error ? e.message : 'Could not undo.', 'error'));
          }
        });
        const cancel = button('Cancel', () => { confirm.replaceWith(undo); cancel.remove(); undo.focus(); });
        undo.replaceWith(confirm, cancel);
        cancel.focus();
      });
      if (edit.canUndo && !edit.large) actions.append(undo);
      card.append(actions);
      body.append(card);
    }
  }
}
