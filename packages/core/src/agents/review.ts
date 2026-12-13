import { diagramModel } from '../diagrams/diagram.ts';
import { parseTrackLine, splitTrackLines, type TrackLine } from '../diagrams/track-lines.ts';
import { diffLines } from '../base/diff.ts';
import { findDiagramBlocks } from '../syntax/shorthand.ts';

export interface EditSnapshot {
  text: string;
  block: Record<string, unknown> & { text?: { title?: string } };
}

export interface AgentEdit {
  id: string;
  canvasId: string;
  nodeId: string;
  label: string;
  kind: 'new' | 'edited' | 'deleted';
  actor: string;
  session: string;
  at: string;
  undone: boolean;
  canUndo: boolean;
  before?: EditSnapshot | null;
  after?: EditSnapshot | null;
  large?: boolean;
  refs?: Record<string, string>;
}

export const EDIT_LABEL = { new: 'Added', edited: 'Edited', deleted: 'Removed' };

const fields = {
  state: 'State', owner: 'Owner', start: 'Start', due: 'Due', priority: 'Priority', estimate: 'Estimate', labels: 'Labels',
  files: 'Files', links: 'Links', milestones: 'Milestones', parent: 'Parent', blockedBy: 'Blocked by', x: 'X', y: 'Y', w: 'Width',
};

function diagrams(text: string) {
  const lines = text.split('\n');
  return findDiagramBlocks(text).map((block) => {
    const { code, lines: tracking } = splitTrackLines(block.body);
    const model = diagramModel({ ...block, body: code });
    const shapes = new Map([...(model?.nodes ?? []), ...(model?.groups ?? [])].map((s) => [s.id, s]));
    const tasks = new Map<string, TrackLine>();
    for (const raw of tracking) {
      const t = parseTrackLine(raw);
      if (t) tasks.set(t.id, t);
    }
    return { source: lines.slice(block.start, block.end + 1).join('\n'), shapes, tasks };
  });
}

export function compareEdit(edit: Pick<AgentEdit, 'before' | 'after'>, resolve: (ref: string) => string = (ref) => ref) {
  const a = edit.before, b = edit.after;
  const previous = a?.text ?? '', next = b?.text ?? '';
  const lines = diffLines(previous ? previous.split('\n') : [], next ? next.split('\n') : []).filter((line) => line.op !== 'same');
  const facts: { name: string; before: string; after: string }[] = [];
  const title = (s?: EditSnapshot | null) => s?.block.text?.title || '—';
  if (title(a) !== title(b)) facts.push({ name: 'Title', before: title(a), after: title(b) });
  function compareFields(left: object | undefined, right: object | undefined, prefix = '', local?: (id: string) => string | undefined) {
    for (const [key, name] of Object.entries(fields)) {
      if ((!left || !right) && ['x', 'y', 'w'].includes(key)) continue;
      const value = (v: unknown): string => {
        if (Array.isArray(v)) return v.map(value).join(', ') || '—';
        if (v && typeof v === 'object') return String((v as { name?: string }).name ?? JSON.stringify(v));
        if (v == null) return '—';
        if (key === 'parent' || key === 'blockedBy') {
          const ref = String(v);
          return (ref.startsWith('#') && local?.(ref.slice(1))) || resolve(ref);
        }
        return key === 'state' ? String(v).replaceAll('-', ' ') : String(v);
      };
      const before = value((left as Record<string, unknown> | undefined)?.[key]);
      const after = value((right as Record<string, unknown> | undefined)?.[key]);
      if (before !== after) facts.push({ name: prefix + name, before, after });
    }
  }
  compareFields(a?.block, b?.block);
  const old = diagrams(previous), current = diagrams(next);
  const pairs = [];
  for (let i = 0; i < Math.max(old.length, current.length); i++) {
    const prev = old[i], now = current[i];
    if (prev?.source === now?.source) continue;
    const added: string[] = [], removed: string[] = [], changed: string[] = [];
    const label = (id: string) => now?.shapes.get(id)?.label || prev?.shapes.get(id)?.label;
    for (const id of new Set([...(prev?.shapes.keys() ?? []), ...(now?.shapes.keys() ?? [])])) {
      const from = prev?.shapes.get(id), to = now?.shapes.get(id);
      const left = prev?.tasks.get(id), right = now?.tasks.get(id);
      if (!from) added.push(id);
      else if (!to) removed.push(id);
      else if (JSON.stringify(from) !== JSON.stringify(to) || JSON.stringify(left) !== JSON.stringify(right)) changed.push(id);
      if (left || right) compareFields(left, right, (label(id) || id) + ' · ', label);
    }
    pairs.push({ no: i + 1, before: prev?.source, after: now?.source, added, removed, changed });
  }
  return { lines, fields: facts, diagrams: pairs };
}
