// Project Stats: totals, editing activity (30 days) and a row per canvas you can open.

import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import type { ProjectInfo, ProjectStats } from '@lanka/core';
import { api } from '../api.ts';
import { ActivityChart } from './ActivityChart.tsx';
import { formatBytes, formatMinutes, num } from '../ui/numbers.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Facts, SplitBar, Summary, topParts } from '../ui/Summary.tsx';
import { formatDateTime, relativeTime } from '../ui/dates.ts';

type Row = ProjectStats['canvases'][number];

export function ProjectStatsView({ project, onOpenCanvas }: { project: ProjectInfo; onOpenCanvas(id: string): void }) {
  const [stats, setStats] = useState<ProjectStats>();
  const [error, setError] = useState<string>();
  const load = useCallback(() => api.projectStats(project.id).then(setStats, (e: Error) => setError(e.message)), [project.id]);
  useEffect(() => void load(), [load]);

  const header = (
    <PageHeader
      level={2}
      title="Stats"
      subtitle="The canvases of this project you can open."
      action={
        <button className="btn" onClick={() => void load()}>
          <RefreshCw size={14} /> Count again
        </button>
      }
    />
  );
  if (!stats) {
    return (
      <div className="pp-scroll">
        <div className="hosting-inner is-wide pp-stats">
          {header}
          <p className="muted">{error ?? 'Counting…'}</p>
        </div>
      </div>
    );
  }
  const { totals, activity, canvases } = stats;
  const columns: Column<Row>[] = [
    {
      id: 'title',
      label: 'Canvas',
      sort: (a, b) => a.title.localeCompare(b.title),
      render: (c) => (
        <button className="dt-link" onClick={() => onOpenCanvas(c.id)}>
          {c.title}
        </button>
      ),
    },
    { id: 'notes', label: 'Notes', align: 'end', mono: true, sort: (a, b) => a.notes - b.notes, render: (c) => num(c.notes) },
    { id: 'words', label: 'Words', align: 'end', mono: true, sort: (a, b) => a.words - b.words, render: (c) => num(c.words) },
    { id: 'files', label: 'Files', align: 'end', mono: true, sort: (a, b) => a.files - b.files, render: (c) => num(c.files) },
    { id: 'bytes', label: 'On disk', align: 'end', mono: true, sort: (a, b) => a.bytes - b.bytes, render: (c) => formatBytes(c.bytes) },
    { id: 'minutes', label: 'Editing', info: 'Editing minutes, all time: one for each minute in which someone changed the canvas.', align: 'end', mono: true, sort: (a, b) => a.minutes - b.minutes, render: (c) => (c.minutes ? formatMinutes(c.minutes) : '–') },
    { id: 'last', label: 'Last edit', mono: true, sort: (a, b) => (a.lastAt ?? '').localeCompare(b.lastAt ?? ''), render: (c) => (c.lastAt ? relativeTime(c.lastAt) : '–') },
  ];
  return (
    <div className="pp-scroll">
      <div className="hosting-inner is-wide pp-stats">
        {header}
        <Summary value={num(totals.notes)} label={totals.notes === 1 ? 'Note' : 'Notes'} note={`${num(totals.words)} words`}>
          {totals.notes > 0 && canvases.length > 1 && <SplitBar label="Notes by canvas" parts={topParts(canvases, (c) => c.id, (c) => c.title, (c) => c.notes)} />}
          <Facts
            items={[
              { label: 'Canvases', value: num(totals.canvases) },
              { label: 'Files', value: num(totals.files), note: formatBytes(totals.bytes) },
            ]}
          />
        </Summary>
        <section className="h-card">
          <header>
            <h2>Activity</h2>
            <p className="muted">Editing minutes in the last 30 days: one for each minute in which someone changed a canvas.</p>
          </header>
          <div className="h-body">
            <ActivityChart days={activity.days} />
            <div className="h-ranks">
              <div>
                <h3>Busiest canvases</h3>
                {activity.canvases.length === 0 && <p className="h-hint">No editing in the last 30 days.</p>}
                <ol>
                  {activity.canvases.map((c) => (
                    <li key={c.canvasId}>
                      <span className="h-rank-name">{c.title}</span>
                      <span className="h-rank-value">{formatMinutes(c.minutes)}</span>
                    </li>
                  ))}
                </ol>
              </div>
              <div>
                <h3>Most active people</h3>
                {activity.people.length === 0 && <p className="h-hint">Nobody yet.</p>}
                <ol>
                  {activity.people.map((p) => (
                    <li key={p.userId}>
                      <span className="h-rank-name">{p.name}</span>
                      <span className="h-rank-value" title={`Last edit ${formatDateTime(p.lastAt)}`}>
                        {formatMinutes(p.minutes)} · {relativeTime(p.lastAt)}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          </div>
        </section>
        <h3 className="pp-section-title">Canvases</h3>
        <DataTable
          label={`Canvases in ${project.name}`}
          rows={canvases}
          columns={columns}
          rowKey={(c) => c.id}
          sort={{ by: 'minutes', dir: 'desc' }}
          menuLabel={(c) => `${c.title}: actions`}
          menu={(c) => [{ label: 'Open canvas', icon: <ExternalLink size={14} />, onClick: () => onOpenCanvas(c.id) }]}
          empty="No canvases you can open yet."
        />
      </div>
    </div>
  );
}
