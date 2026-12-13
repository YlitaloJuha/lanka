import type { KeyboardEvent } from 'react';
import { DraftingCompass, FileText, LayoutTemplate, ListChecks, Milestone, Plus, Scale, Siren, type LucideIcon } from 'lucide-react';
import type { TemplateInfo, TemplatePreview, TrackedItem } from '@lanka/core';

const ICONS: Record<string, LucideIcon> = {
  '': Plus,
  'feature-spec': ListChecks,
  'design-doc': FileText,
  'engineering-review': DraftingCompass,
  'decision-record': Scale,
  'release-plan': Milestone,
  'incident-review': Siren,
};

const BLANK = { id: '', title: 'Blank', description: 'An empty canvas.' };

type MiniNote = TemplatePreview['notes'][number];

function dependencyPath(a: MiniNote, b: MiniNote) {
  const x = a.x + a.w / 2, y = a.y + a.h / 2, u = b.x + b.w / 2, v = b.y + b.h / 2;
  const mx = (x + u) / 2, my = (y + v) / 2;
  return Math.abs(x - u) > Math.abs(y - v) ? `M${x},${y} C${mx},${y} ${mx},${v} ${u},${v}` : `M${x},${y} C${x},${my} ${u},${my} ${u},${v}`;
}

function previewLinks(plan: TemplatePreview, tasks: TrackedItem[]) {
  const notes = new Map(plan.notes.map((n) => [n.id, n]));
  const edges = new Map<string, string>();
  const waiting = new Set<string>();
  const done = new Set<string>();
  for (const task of tasks) {
    const target = notes.get(task.nodeId);
    if (!target) continue;
    if (task.blocked) waiting.add(task.nodeId);
    if (!task.key && task.state === 'done') done.add(task.nodeId);
    for (const link of task.blockedBy ?? []) {
      if (!link.found || !link.nodeId || link.canvasId !== task.canvasId) continue;
      const source = notes.get(link.nodeId);
      if (source && source !== target) edges.set(link.nodeId + '/' + task.nodeId, dependencyPath(source, target));
    }
  }
  return { edges, waiting, done };
}

export function CanvasLayout({ plan, label, tasks }: { plan: TemplatePreview; label: string; tasks?: TrackedItem[] }) {
  const links = tasks && previewLinks(plan, tasks);
  return (
    <svg role="img" aria-label={label} viewBox={`-8 -8 ${plan.w + 16} ${plan.h + 16}`}>
      {plan.frames.map((f, i) => <rect key={i} className="tpl-frame" color={`#${f.accent}`} x={f.x} y={f.y} width={f.w} height={f.h} rx={14} />)}
      {links && [...links.edges].map(([key, path]) => <path key={key} className="pc-dependency" d={path} vectorEffect="non-scaling-stroke" />)}
      {plan.notes.map((n, i) => (
        <g key={i} transform={`translate(${n.x} ${n.y})`}
          className={n.id && links?.waiting.has(n.id) ? 'pc-waiting' : n.id && links?.done.has(n.id) ? 'pc-done' : undefined}>
          <rect className="tpl-note" width={n.w} height={n.h} rx={12} />
          {n.kind === 'diagram' ? (
            <g className="tpl-flow" transform={`translate(0 ${n.h / 2})`}>
              <line x1={n.w * 0.2} x2={n.w * 0.8} stroke="currentColor" />
              {[0.2, 0.5, 0.8].map((x) => <circle key={x} cx={n.w * x} r={Math.min(n.w * 0.07, n.h / 5)} />)}
            </g>
          ) : <>
            <rect className={n.tracked ? 'tpl-tracked' : 'tpl-line'} x={n.w * 0.1} y={n.h * 0.2} width={n.w * 0.55} height={Math.min(16, n.h * 0.15)} rx={6} />
            {tasks && n.kind === 'note' && <g className="pc-copy">
              <rect x={n.w * 0.1} y={n.h * 0.48} width={n.w * 0.78} height={Math.min(9, n.h * 0.08)} rx={4} />
              <rect x={n.w * 0.1} y={n.h * 0.68} width={n.w * 0.46} height={Math.min(9, n.h * 0.08)} rx={4} />
            </g>}
          </>}
        </g>
      ))}
    </svg>
  );
}

function Preview({ template }: { template?: TemplateInfo }) {
  const plan = template?.preview;
  const count = template?.notes ?? 0;
  const notes = `${count} ${count === 1 ? 'note' : 'notes'}`;
  return (
    <div className="tpl-preview">
      <div className="tpl-map">
        {plan && plan.w > 0 && plan.h > 0 ? <CanvasLayout plan={plan} label={`${template?.title} layout, ${notes}`} /> : <Plus size={22} aria-hidden />}
      </div>
      <div className="tpl-caption">
        <strong>{template?.title ?? BLANK.title}</strong>
        {template && <span>{notes}</span>}
      </div>
      <p>{template?.description || (template ? template.projectName : 'Double-click anywhere to write your first note.')}</p>
    </div>
  );
}

/** "Start from": Blank, the built-in templates and the team's, as one quiet list of radios (↑ ↓ move, Enter starts). */
export function TemplatePicker({ templates, value, onChange, onPick }: { templates?: TemplateInfo[]; value: string; onChange(id: string): void; onPick(): void }) {
  const builtin = templates?.filter((t) => t.kind === 'builtin') ?? [];
  const team = templates?.filter((t) => t.kind === 'team') ?? [];
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    onPick();
  };
  const row = (t: Pick<TemplateInfo, 'id' | 'title' | 'description'> & Partial<TemplateInfo>) => {
    const Icon = ICONS[t.id] ?? LayoutTemplate;
    const key = t.id || 'blank';
    return (
      <label key={key} className="tpl-row" data-template={key} onDoubleClick={onPick}>
        <input
          type="radio"
          name="template"
          className="sr-only"
          value={t.id}
          checked={value === t.id}
          onChange={() => onChange(t.id)}
          onKeyDown={onKey}
          aria-description={t.description || (t.by ? `Offered by ${t.by}` : undefined)}
          {...(t.id === '' ? { 'data-autofocus': true } : {})}
        />
        <Icon size={16} className="tpl-icon" aria-hidden />
        <span className="tpl-title">{t.title}
          {t.kind === 'team' && <small className="tpl-where">{t.scope === 'all' ? 'For everyone' : t.projectName}</small>}
        </span>
      </label>
    );
  };
  return (
    <div className="tpl-choice">
      <fieldset className="tpl-picker">
        <legend className="sr-only">Start from</legend>
        {row(BLANK)}
        {builtin.map(row)}
        {team.length > 0 && (
          <>
            <div className="tpl-group" aria-hidden>
              Your team’s templates
            </div>
            {team.map(row)}
          </>
        )}
        {!templates && <p className="muted tpl-loading">Loading templates…</p>}
      </fieldset>
      <Preview template={templates?.find((t) => t.id === value)} />
    </div>
  );
}
