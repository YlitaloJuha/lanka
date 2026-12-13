// Issues from another tracker (the Import dialog's second tab): a CSV export (Jira, Linear, any CSV) or the project's
// linked GitHub repository's issues. Every choice previews again (the server keeps the file for 15 minutes); nothing
// is written until Import.

import { useEffect, useMemo, useRef, useState } from 'react';
import { FileSpreadsheet, GitBranch, RefreshCw } from 'lucide-react';
import {
  CSV_FIELDS,
  CSV_FIELD_LABELS,
  LIMITS,
  MILESTONE_KIND_LABELS,
  PRIORITY_LABELS,
  TRACKER_IMPORT,
  TRACKER_LABELS,
  TRACK_LABELS,
  TRACK_PRIORITIES,
  TRACK_STATES,
  parseCsv,
  type CanvasEntry,
  type CsvField,
  type CsvMapping,
  type ImportPriority,
  type ImportState,
  type ProjectInfo,
  type TrackerInput,
  type TrackerPreview,
  type TrackerResult,
  type TrackerRow,
  type TrackerSource,
} from '@lanka/core';
import { api, ApiError } from '../api.ts';
import { announce } from '../ui/announce.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { Field } from '../ui/Field.tsx';
import { Pill } from '../ui/Pill.tsx';
import { Tabs } from '../ui/Tabs.tsx';
import { reloadMilestones } from '../tasks/useMilestones.ts';
import './tracker-import.css';
import { Loading } from '../ui/Throbber.tsx';

type From = 'csv' | 'github';
type CsvKind = Exclude<TrackerSource, 'github'>;
interface Make {
  on: boolean;
  start?: string;
  due?: string;
}

const CHANGE: Record<TrackerRow['change'], { label: string; tone: 'info' | 'warn' | 'neutral' | 'ok' }> = {
  add: { label: 'New', tone: 'info' },
  update: { label: 'Update', tone: 'warn' },
  same: { label: 'Same', tone: 'ok' },
  gone: { label: 'Deleted here', tone: 'neutral' },
  skip: { label: 'Left out', tone: 'neutral' },
};
const FIELD_WORDS: Record<string, string> = { title: 'title', text: 'text', state: 'state', owner: 'owner', priority: 'priority', estimate: 'estimate', labels: 'labels', start: 'start', due: 'due', milestones: 'milestones', parent: 'part of', blockedBy: 'blocked by' };
const STATE_CHOICES: { value: ImportState; label: string }[] = [...TRACK_STATES.map((s) => ({ value: s, label: TRACK_LABELS[s] })), { value: 'skip', label: 'Don’t import' }];
const PRIORITY_CHOICES: { value: ImportPriority; label: string }[] = [{ value: 'none', label: 'No priority' }, ...TRACK_PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABELS[p] }))];
const HOW: Record<string, string> = { email: 'by email', name: 'by name', handle: 'by user name', chosen: 'chosen' };
const stem = (name: string) => name.replace(/\.[^.]+$/, '').trim();
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function TrackerImport({ project, canvases, canvasId, onDone }: { project: ProjectInfo; canvases: CanvasEntry[]; canvasId?: string; onDone(id: string): void }) {
  const [from, setFrom] = useState<From>('csv');
  const [file, setFile] = useState<{ name: string; text: string }>();
  const [kind, setKind] = useState<CsvKind | 'auto'>('auto');
  const [gh, setGh] = useState<{ state: 'open' | 'all'; label: string; milestone: string }>({ state: 'open', label: '', milestone: '' });
  const [ghRead, setGhRead] = useState(0);
  const [into, setInto] = useState<string>(canvasId ?? 'new');
  const touchedInto = useRef(!!canvasId);
  const [title, setTitle] = useState('');
  const [visibility, setVisibility] = useState<'project' | 'private'>('project');
  const [columns, setColumns] = useState<CsvMapping>({});
  const [states, setStates] = useState<Record<string, ImportState>>({});
  const [priorities, setPriorities] = useState<Record<string, ImportPriority>>({});
  const [owners, setOwners] = useState<Record<string, string>>({});
  const [linkPattern, setLinkPattern] = useState('');
  const [make, setMake] = useState<Record<string, Make>>({});
  const [preview, setPreview] = useState<TrackerPreview>();
  const [result, setResult] = useState<TrackerResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const stash = useRef<string>(undefined);
  const seq = useRef(0);
  const picker = useRef<HTMLInputElement>(null);
  // The file's columns, so a file Lanka can't read yet can still be mapped
  const header = useMemo(() => {
    if (!file) return undefined;
    const t = parseCsv(file.text, { rows: TRACKER_IMPORT.items + 1, columns: TRACKER_IMPORT.columns, field: TRACKER_IMPORT.text });
    return 'error' in t ? undefined : [...new Set(t.header)];
  }, [file]);
  const editable = canvases.filter((c) => c.projectId === project.id && c.myRole === 'editor');
  const label = from === 'github' ? TRACKER_LABELS.github : TRACKER_LABELS[preview?.source ?? (kind === 'auto' ? 'csv' : kind)];

  const body = (): TrackerInput => {
    const createMilestones = Object.entries(make)
      .filter(([, m]) => m.on)
      .map(([name, m]) => ({ name, ...(m.start ? { start: m.start } : {}), ...(m.due ? { due: m.due } : {}) }));
    return {
      source: from === 'github' ? 'github' : kind,
      ...(from === 'github' ? { github: { state: gh.state, ...(gh.label.trim() ? { label: gh.label.trim() } : {}), ...(gh.milestone.trim() ? { milestone: gh.milestone.trim() } : {}) } } : {}),
      ...(into === 'new' ? { title: title.trim() || (file && from === 'csv' ? stem(file.name) : '') || `${label} import`, visibility } : { canvasId: into }),
      ...(Object.keys(columns).length ? { columns } : {}),
      ...(Object.keys(states).length ? { states } : {}),
      ...(Object.keys(priorities).length ? { priorities } : {}),
      ...(Object.keys(owners).length ? { owners } : {}),
      ...(linkPattern.trim() ? { linkPattern: linkPattern.trim() } : {}),
      ...(createMilestones.length ? { createMilestones } : {}),
    };
  };

  const send = async (dryRun: boolean) => {
    const input = body();
    const withSource = (): TrackerInput => (from === 'csv' && file ? { ...input, text: file.text, fileName: file.name } : input);
    try {
      return await api.trackerImport(project.id, { ...(stash.current ? { ...input, stash: stash.current } : withSource()), dryRun });
    } catch (e) {
      // The server forgot the file: send it again
      if (e instanceof ApiError && e.status === 410 && from === 'csv' && file) return api.trackerImport(project.id, { ...withSource(), dryRun });
      throw e;
    }
  };

  // Every change previews again, a moment after the last one
  const ready = from === 'csv' ? !!file : ghRead > 0;
  const options = JSON.stringify([from, kind, into, title, visibility, columns, states, priorities, owners, linkPattern, make, ghRead]);
  useEffect(() => {
    if (!ready || result) return;
    const mine = ++seq.current;
    const t = setTimeout(() => {
      setBusy(true);
      send(true).then(
        (p) => {
          if (mine !== seq.current) return;
          stash.current = p.stash;
          setPreview(p);
          setError(undefined);
          setBusy(false);
          const home = p.earlier.find((e) => e.editable);
          if (!touchedInto.current && home && into === 'new') {
            touchedInto.current = true;
            setInto(home.canvasId);
          }
        },
        (e: Error) => {
          if (mine !== seq.current) return;
          setPreview(undefined);
          setError(e.message);
          setBusy(false);
        },
      );
    }, 250);
    return () => clearTimeout(t);
  }, [options, ready, result]); // eslint-disable-line react-hooks/exhaustive-deps

  const reset = () => {
    stash.current = undefined;
    setPreview(undefined);
    setColumns({});
    setStates({});
    setPriorities({});
    setOwners({});
    setMake({});
    setError(undefined);
  };

  const pick = async (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    if (f.size > TRACKER_IMPORT.bytes) return setError(`A CSV file can be at most ${TRACKER_IMPORT.bytes / 1e6} MB`);
    reset();
    setKind('auto');
    setFile({ name: f.name, text: await f.text() });
  };

  const run = async () => {
    setBusy(true);
    setError(undefined);
    seq.current++;
    try {
      const done = (await send(false)) as TrackerResult;
      setResult(done);
      if (done.milestonesMade.length) reloadMilestones(project.id);
      announce(`Imported: ${done.made} new, ${done.updated} updated`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    return (
      <div className="stack ti-done">
        <p>
          <b>{result.canvasTitle}</b>: {plural(result.made, 'new note')}
          {result.updated ? `, ${result.updated} updated` : ''}.
          {result.milestonesMade.length ? ` Made ${result.milestonesMade.join(', ')}.` : ''}
          {result.held.length ? ` ${plural(result.held.length, 'item was', 'items were')} left as they are: someone is editing them. Import again later to bring them in.` : ''}
        </p>
        {result.canvasId && (
          <button className="btn primary" onClick={() => onDone(result.canvasId)}>
            Open it
          </button>
        )}
      </div>
    );
  }

  const counts = preview?.counts;
  const todo = (counts?.add ?? 0) + (counts?.update ?? 0);
  const rows = preview?.rows ?? [];
  const cols: Column<TrackerRow>[] = [
    { id: 'key', label: 'Key', mono: true, render: (r) => (r.url ? <a href={r.url} target="_blank" rel="noreferrer">{r.key}</a> : r.key) },
    { id: 'title', label: 'Title', render: (r) => r.title },
    {
      id: 'change',
      label: 'Change',
      render: (r) => (
        <span className="ti-change">
          <Pill tone={CHANGE[r.change].tone}>{CHANGE[r.change].label}</Pill>
          {r.fields?.length ? <span className="muted small">{r.fields.map((f) => FIELD_WORDS[f] ?? f).join(', ')}</span> : null}
          {r.kept?.length ? <span className="muted small" title="Changed here and in the tracker: Lanka keeps what is here">kept {r.kept.map((f) => FIELD_WORDS[f] ?? f).join(', ')}</span> : null}
        </span>
      ),
    },
    { id: 'state', label: 'State', render: (r) => (r.state ? TRACK_LABELS[r.state] : '') },
    { id: 'owner', label: 'Owner', render: (r) => r.owner ?? '' },
    { id: 'more', label: 'Plan', render: (r) => [r.priority && PRIORITY_LABELS[r.priority], r.estimate !== undefined && `${r.estimate}`, ...(r.milestones ?? []), r.parent && `part of ${r.parent}`].filter(Boolean).join(' · ') },
  ];

  return (
    <div className="stack ti">
      {project.repo && (
        <Tabs<From>
          label="Where the issues are"
          value={from}
          onChange={(f) => {
            reset();
            setFrom(f);
          }}
          items={[
            { id: 'csv', label: 'A CSV export' },
            { id: 'github', label: `Issues on ${project.repo.repo}` },
          ]}
        />
      )}
      {from === 'csv' ? (
        <div className="stack">
          <p className="muted small">Export issues from Jira (Filters → Export → CSV, all fields) or Linear (Settings → Export → CSV), or any spreadsheet as CSV with a column for the title. Lanka reads the file in your browser and sends it to this server only.</p>
          <div className="picker">
            <button className="btn" onClick={() => picker.current?.click()}>
              <FileSpreadsheet size={14} /> {file ? 'Another file…' : 'Choose a CSV file…'}
            </button>
            {file && (
              <select aria-label="Read it as" value={kind === 'auto' ? (preview?.source ?? 'auto') : kind} onChange={(e) => setKind(e.target.value as CsvKind)}>
                {(['jira', 'linear', 'csv'] as const).map((k) => (
                  <option key={k} value={k}>
                    {k === 'csv' ? 'Read as another CSV' : `Read as a ${TRACKER_LABELS[k]} export`}
                  </option>
                ))}
                {!preview && <option value="auto">Reading…</option>}
              </select>
            )}
          </div>
          {file && <p className="small ti-file">{file.name}</p>}
          <input ref={picker} type="file" hidden accept=".csv,.tsv,text/csv,text/tab-separated-values" onChange={(e) => void pick(e.target.files)} />
        </div>
      ) : (
        <div className="ti-grid">
          <Field label="Issues">
            <select value={gh.state} onChange={(e) => setGh({ ...gh, state: e.target.value as 'open' | 'all' })}>
              <option value="open">Open ones</option>
              <option value="all">Open and closed</option>
            </select>
          </Field>
          <Field label="With the label">
            <input value={gh.label} maxLength={100} placeholder="Any" onChange={(e) => setGh({ ...gh, label: e.target.value })} />
          </Field>
          <Field label="In the milestone">
            <input value={gh.milestone} maxLength={100} placeholder="Any" onChange={(e) => setGh({ ...gh, milestone: e.target.value })} />
          </Field>
          <button
            className="btn ti-read"
            disabled={busy}
            onClick={() => {
              stash.current = undefined;
              setGhRead((n) => n + 1);
            }}
          >
            {ghRead ? <RefreshCw size={14} /> : <GitBranch size={14} />} {ghRead ? 'Read again' : 'Read issues'}
          </button>
        </div>
      )}

      {ready && (
        <div className="ti-grid">
          <Field label="Into">
            <select
              value={into}
              onChange={(e) => {
                touchedInto.current = true;
                setInto(e.target.value);
              }}
            >
              <option value="new">A new canvas</option>
              {editable.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </Field>
          {into === 'new' && (
            <>
              <Field label="Its name">
                <input value={title} maxLength={LIMITS.title} placeholder={(file && from === 'csv' && stem(file.name)) || `${label} import`} onChange={(e) => setTitle(e.target.value)} />
              </Field>
              <Field label="Who can open it">
                <select value={visibility} onChange={(e) => setVisibility(e.target.value as 'project' | 'private')}>
                  <option value="project">Everyone in {project.name}</option>
                  <option value="private">Only you</option>
                </select>
              </Field>
            </>
          )}
        </div>
      )}

      {from === 'csv' && header && (
        <details className="ti-section" open={!preview && !!error}>
          <summary>Columns</summary>
          <div className="ti-map">
            {CSV_FIELDS.map((f: CsvField) => (
              <Field key={f} label={CSV_FIELD_LABELS[f]}>
                <select value={columns[f] ?? preview?.mapping?.[f] ?? ''} onChange={(e) => setColumns({ ...columns, [f]: e.target.value })}>
                  <option value="">None</option>
                  {header.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </Field>
            ))}
          </div>
        </details>
      )}

      {preview && (
        <>
          <p className="ti-summary" aria-live="polite">
            {plural(preview.total, 'item')}: <b>{counts!.add} new</b>
            {counts!.update ? `, ${counts!.update} to update` : ''}
            {counts!.same ? `, ${counts!.same} the same` : ''}
            {counts!.skip ? `, ${counts!.skip} left out` : ''}
            {counts!.gone ? `, ${counts!.gone} deleted here since` : ''}
            {preview.target.isNew ? ` on a new canvas, ${preview.target.title}` : ` on ${preview.target.title}`}
            {preview.frames ? `, ${plural(preview.frames, 'epic')} framed with ${preview.frames === 1 ? 'its' : 'their'} items` : ''}.
            {preview.earlier.length > 0 && ` Imported before: updates go to ${preview.earlier.map((e) => e.title).join(', ')}.`}
          </p>
          {preview.warnings.length > 0 && (
            <ul className="ti-warnings">
              {preview.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}

          <details className="ti-section" open>
            <summary>Statuses</summary>
            <div className="ti-map">
              {preview.statuses.map((s) => (
                <Field key={s.name} label={`${s.name} (${s.items})`}>
                  <select value={s.state} onChange={(e) => setStates({ ...states, [s.name]: e.target.value as ImportState })}>
                    {STATE_CHOICES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </Field>
              ))}
            </div>
          </details>

          {preview.priorities.length > 0 && (
            <details className="ti-section">
              <summary>Priorities</summary>
              <div className="ti-map">
                {preview.priorities.map((p) => (
                  <Field key={p.name} label={`${p.name} (${p.items})`}>
                    <select value={p.priority} onChange={(e) => setPriorities({ ...priorities, [p.name]: e.target.value as ImportPriority })}>
                      {PRIORITY_CHOICES.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                ))}
              </div>
            </details>
          )}

          {preview.people.length > 0 && (
            <details className="ti-section" open={preview.people.some((p) => !p.userId)}>
              <summary>Owners</summary>
              <p className="muted small">Owners come from the people who can open the canvas. Assignees Lanka can’t match stay without an owner.</p>
              <div className="ti-map">
                {preview.people.map((p) => (
                  <Field key={p.name} label={`${p.name} (${p.items})`} hint={p.how ? `Matched ${HOW[p.how]}` : 'No match'}>
                    <select value={p.userId ?? ''} onChange={(e) => setOwners({ ...owners, [p.name]: e.target.value })}>
                      <option value="">No owner</option>
                      {preview.candidates.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                ))}
              </div>
            </details>
          )}

          {preview.milestones.length > 0 && (
            <details className="ti-section" open={preview.milestones.some((m) => !m.exists && m.canCreate)}>
              <summary>Milestones</summary>
              <ul className="ti-milestones">
                {preview.milestones.map((m) => {
                  const mk = make[m.name] ?? { on: false };
                  const set = (next: Partial<Make>) => setMake({ ...make, [m.name]: { ...mk, ...next } });
                  return (
                    <li key={m.name}>
                      <span className="ti-ms-name">
                        <b>{m.name}</b> <span className="muted small">{MILESTONE_KIND_LABELS[m.kind]} · {plural(m.items, 'item')}</span>
                      </span>
                      {m.exists ? (
                        <span className="muted small">{m.closed ? 'In the project, closed' : 'In the project'}</span>
                      ) : m.canCreate ? (
                        <span className="ti-ms-make">
                          <label className="check">
                            <input type="checkbox" checked={mk.on} onChange={(e) => set({ on: e.target.checked })} /> Make it
                          </label>
                        </span>
                      ) : (
                        <span className="muted small">Not in the project: its items go without</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </details>
          )}

          {from === 'csv' && preview.source !== 'csv' && preview.linkHint && !preview.mapping?.url && (
            <Field label="Links back" hint={`An issue’s address with {key}, such as ${preview.linkHint}. Without one, each note names its key.`}>
              <input value={linkPattern} maxLength={300} placeholder={preview.linkHint} onChange={(e) => setLinkPattern(e.target.value)} />
            </Field>
          )}

          <DataTable label="Items" rows={rows} columns={cols} rowKey={(r) => r.key} empty="No items" />
          {preview.total > rows.length && <p className="muted small">The first {rows.length} of {preview.total}, changes first.</p>}
        </>
      )}

      {busy && <p className="muted small"><Loading label={preview ? 'Checking…' : 'Reading…'} /></p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {preview && (
        <button className="btn primary" disabled={busy || !todo} onClick={() => void run()}>
          {todo ? `Import ${counts!.add} new${counts!.update ? `, update ${counts!.update}` : ''}` : 'Nothing to import'}
        </button>
      )}
    </div>
  );
}
