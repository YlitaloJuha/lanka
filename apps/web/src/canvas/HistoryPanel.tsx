// A node's history: versions with what changed in each (and state, owner and due changes between them), restore,
// and "compare with what you last saw".

import { useCallback, useContext, useEffect, useState } from 'react';
import { GitCompareArrows, RotateCcw } from 'lucide-react';
import { diffLines, type DiffOp, type FieldChange, type VersionInfo } from '@lanka/core';
import { api } from '../api.ts';
import { colorFor, initials } from '../presence.ts';
import { relativeTime } from '../ui/dates.ts';
import { askConfirm } from '../ui/confirm.tsx';
import { FlagChip, KIND_LABELS, sinceLabel } from './changeLook.tsx';
import { CanvasContext } from '../editor/canvas-context.ts';
import { takeCompare, textAt, useCompareRequest } from '../markdown/useChanges.ts';

const SOURCE: Record<string, string> & { editor: string } = {
  base: 'Text before history began',
  editor: 'Edited',
  other: 'Changed outside an editing session',
  outside: 'Edited in the files',
  api: 'Written through the API',
  restore: 'Restored an older version',
  import: 'Imported from a tracker',
  editing: 'Not in history yet',
};
/** Versions recorded under a source Lanka no longer writes keep their label; anything else unknown reads as an edit. */
const OLD_SOURCE: Record<string, string> = { relink: 'Links updated after a note was renamed' };
const sourceLabel = (s: string) => SOURCE[s] ?? OLD_SOURCE[s] ?? SOURCE.editor;

interface Props {
  canvasId: string;
  nodeId: string;
  title: string;
  /** Editor, and nobody else holds the node. */
  canRestore: boolean;
  /** Changes when the node's lock changes (a session may have just been recorded). */
  refreshKey: string;
  /** When you last looked at the canvas: offers "compare with what you last saw". */
  since?: string;
}

export function HistoryPanel({ canvasId, nodeId, title, canRestore, refreshKey, since }: Props) {
  const [versions, setVersions] = useState<VersionInfo[]>();
  const [fields, setFields] = useState<FieldChange[]>([]);
  /** Comparing the newest version with the text as of this time (Show diff in Changes). */
  const [compare, setCompare] = useState(() => takeCompare(nodeId));
  const [compareDiff, setCompareDiff] = useState<DiffOp[] | null>();
  const request = useCompareRequest();
  const me = useContext(CanvasContext)?.me.id;
  useEffect(() => {
    if (request?.nodeId !== nodeId) return;
    setCompare(takeCompare(nodeId));
  }, [request, nodeId]);
  /** The version you clicked; otherwise the newest is shown. */
  const [picked, setPicked] = useState<number>();
  const [diff, setDiff] = useState<DiffOp[]>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  /** After a restore: the version it put back, and the one it replaced (Undo restores that). */
  const [undo, setUndo] = useState<{ restored: number; back: number }>();

  const load = useCallback(async () => {
    try {
      const { versions: list, fields: changed } = await api.history(canvasId, nodeId);
      setVersions(list);
      setFields(changed ?? []);
      setPicked((p) => (p && list.some((v) => v.seq === p) ? p : undefined));
      setError(undefined);
      return list;
    } catch (e) {
      setError((e as Error).message);
      return undefined;
    }
  }, [canvasId, nodeId]);

  // Sessions are recorded as their lock ends: reload a moment after it changes
  useEffect(() => {
    const timer = setTimeout(load, 300);
    return () => clearTimeout(timer);
  }, [load, refreshKey]);

  const seq = picked ?? versions?.[0]?.seq;

  useEffect(() => {
    if (!versions || seq === undefined) return setDiff(undefined);
    const i = versions.findIndex((v) => v.seq === seq);
    const prev = versions[i + 1];
    let live = true;
    void Promise.all([api.version(canvasId, nodeId, seq), prev ? api.version(canvasId, nodeId, prev.seq) : Promise.resolve(undefined)]).then(([v, p]) => {
      if (!live) return;
      setDiff(diffLines(p ? p.text.split('\n') : [], v.text.split('\n')));
    });
    return () => {
      live = false;
    };
  }, [canvasId, nodeId, versions, seq]);

  const restore = async (target: number | undefined, isUndo = false) => {
    if (target === undefined || (!isUndo && !(await askConfirm(`Put version ${target} back? The current text stays in history.`, { ok: 'Put it back' })))) return;
    setBusy(true);
    try {
      await api.restore(canvasId, nodeId, target);
      setPicked(undefined);
      const list = await load();
      // Newest is the restore itself; the one before it is what was replaced
      setUndo(!isUndo && list?.[1] ? { restored: target, back: list[1].seq } : undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Compare: the text you last saw against the newest version
  useEffect(() => {
    if (!compare || !versions?.length) return setCompareDiff(undefined);
    let live = true;
    void Promise.all([textAt(canvasId, nodeId, compare, me), api.version(canvasId, nodeId, versions[0]!.seq)]).then(
      ([then, now]) => {
        if (!live) return;
        setCompareDiff(then === undefined ? null : diffLines(then.split('\n'), now.text.split('\n')));
      },
      () => live && setCompareDiff(null),
    );
    return () => {
      live = false;
    };
  }, [compare, versions, canvasId, nodeId, me]);

  const latest = versions?.[0]?.seq;
  const changedSince = !!since && !!versions?.some((v) => v.at > since && v.source !== 'base' && v.userId !== me);
  /** Versions with the field changes between them, newest first; a flagged edit's flags go on its version. */
  const flagged = fields.filter((f) => f.kind === 'edited');
  const flagsOf = (v: VersionInfo) => flagged.find((f) => Math.abs(Date.parse(f.at) - Date.parse(v.at)) < 5000)?.flags ?? [];
  const timeline = [...(versions ?? []).map((v) => ({ at: v.at, v })), ...fields.filter((f) => f.kind !== 'edited').map((f) => ({ at: f.at, f }))].sort((a, b) =>
    a.at < b.at ? 1 : a.at > b.at ? -1 : 0,
  );
  return (
    <div className="lk-history">
      <h3 className="lk-history-note" title={title}>
        {title || 'Untitled'}
      </h3>
      {error && <p className="form-error pad" role="alert">{error}</p>}
        <section>
          {undo && (
            <div className="lk-undo">
              Restored v{undo.restored}.
              <button className="btn small" onClick={() => void restore(undo.back, true)} disabled={busy}>
                Undo
              </button>
            </div>
          )}
          {versions?.length === 0 && <p className="lk-panel-empty">No versions yet. One is saved each time someone closes the editor.</p>}
          {compare ? (
            <div className="lk-diff">
              <div className="lk-diff-head">
                <span>Since you last looked ({sinceLabel(compare)})</span>
                <button className="btn small" onClick={() => setCompare(undefined)}>
                  Versions
                </button>
              </div>
              {compareDiff === null ? (
                <p className="lk-panel-empty">No version from then: the note is newer than your last look.</p>
              ) : (
                <>
                  <DiffView diff={compareDiff ?? []} />
                </>
              )}
            </div>
          ) : (
            <>
              {changedSince && (
                <button className="btn small lk-compare" onClick={() => setCompare(since)}>
                  <GitCompareArrows size={12} /> Compare with what you last saw
                </button>
              )}
              <ul className="lk-versions">
                {timeline.map((t) =>
                  'v' in t && t.v ? (
                    <li key={t.v.seq}>
                      <button className={t.v.seq === seq ? 'is-on' : ''} onClick={() => setPicked(t.v.seq)}>
                        <Who name={t.v.userName} id={t.v.userId} />
                        <span className="lk-version-text">
                          <b>{t.v.userName}</b>
                          <small>
                            {sourceLabel(t.v.source)} · {relativeTime(t.v.at)}
                          </small>
                          {flagsOf(t.v).length > 0 && (
                            <span className="lk-version-flags">
                              {flagsOf(t.v).map((fl) => (
                                <FlagChip key={fl} flag={fl} size={11} />
                              ))}
                            </span>
                          )}
                        </span>
                        <span className="lk-version-seq">v{t.v.seq}</span>
                      </button>
                    </li>
                  ) : (
                    'f' in t &&
                    t.f && (
                      <li key={`f:${t.f.at}:${t.f.kind}:${t.f.key}`} className="lk-field-change">
                        <span className="lk-field-text">
                          <b>{KIND_LABELS[t.f.kind]}</b>
                          {t.f.key ? ` · ${t.f.label}` : ''} · {t.f.text}
                          <small>
                            {t.f.by} · {relativeTime(t.f.at)}
                          </small>
                        </span>
                        {t.f.flags.map((fl) => (
                          <FlagChip key={fl} flag={fl} size={11} />
                        ))}
                      </li>
                    )
                  ),
                )}
              </ul>
            </>
          )}
          {!compare && diff && (
            <div className="lk-diff">
              <div className="lk-diff-head">
                <span>{seq === versions?.at(-1)?.seq ? 'First version' : 'Changes in this version'}</span>
                {canRestore && seq !== latest && (
                  <button className="btn small" onClick={() => void restore(seq)} disabled={busy}>
                    <RotateCcw size={12} /> Restore
                  </button>
                )}
              </div>
              <DiffView diff={diff} />
            </div>
          )}
        </section>
    </div>
  );
}

const CONTEXT = 3;

/** The changed lines with a few around them; longer unchanged stretches fold into a button that shows them. */
function DiffView({ diff }: { diff: DiffOp[] }) {
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const [shown, setShown] = useState(diff);
  if (shown !== diff) {
    setShown(diff);
    setOpen(new Set());
  }
  const changed = diff.some((d) => d.op !== 'same');
  const rows: ({ at: number } | { fold: number; count: number })[] = [];
  for (let i = 0; i < diff.length; ) {
    let j = i;
    while (j < diff.length && diff[j]!.op === 'same') j++;
    if (j === i) {
      rows.push({ at: i++ });
      continue;
    }
    const head = i === 0 ? 0 : CONTEXT;
    const tail = j === diff.length ? 0 : CONTEXT;
    const hidden = j - i - head - tail;
    if (changed && hidden > 3 && !open.has(i)) {
      for (let k = i; k < i + head; k++) rows.push({ at: k });
      rows.push({ fold: i, count: hidden });
      for (let k = j - tail; k < j; k++) rows.push({ at: k });
    } else for (let k = i; k < j; k++) rows.push({ at: k });
    i = j;
  }
  return (
    <pre>
      {rows.map((r) => {
        if ('fold' in r)
          return (
            <button key={`f${r.fold}`} type="button" className="lk-diff-fold" onClick={() => setOpen(new Set([...open, r.fold]))}>
              ⋯ {r.count} unchanged lines
            </button>
          );
        const d = diff[r.at]!;
        return (
          <div key={r.at} className={`lk-diff-line is-${d.op}`}>
            <span>{d.op === 'add' ? '+' : d.op === 'del' ? '−' : ' '}</span>
            {d.text || ' '}
          </div>
        );
      })}
    </pre>
  );
}

function Who({ name, id }: { name: string; id?: string }) {
  return (
    <span className="avatar" style={{ background: id ? colorFor(id) : 'var(--faint)' }}>
      {id ? initials(name) : '·'}
    </span>
  );
}
