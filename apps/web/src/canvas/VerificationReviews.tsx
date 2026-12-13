import { useState } from 'react';
import { BookOpen, ClipboardCheck, FileCheck2, FileClock, GitBranch } from 'lucide-react';
import { nodeDisplayTitle, nodePages, nodesMap, type VerificationReview } from '@lanka/core';
import { writeReview } from '../data/project.ts';
import { useCanvas } from '../editor/canvas-context.ts';
import { intent } from '../motion.ts';
import { showImpact } from '../shell/onboarding.ts';
import { useItemLinks } from '../tasks/useItemLinks.ts';
import { announce } from '../ui/announce.ts';
import { formatDateTime } from '../ui/dates.ts';
import { Modal } from '../ui/Modal.tsx';
import { ReviewFacts, ReviewLines, ReviewState } from '../tasks/ReviewSummary.tsx';
import { reviewChanges, verification } from '../tasks/verification.ts';
import './reviews.css';

export type Checks = ReturnType<typeof verification> & {
  title: string;
  history: VerificationReview[];
  changes: ReturnType<typeof reviewChanges> | undefined;
};

function reviewer(r: VerificationReview) {
  return <>{r.name || r.by} · {formatDateTime(r.at)}</>;
}

export function VerificationReviews({ groups, initial, read, close }: { groups: Map<string, Checks>; initial: string; read(id: string): void; close(): void }) {
  const { doc, canvasId, readOnly } = useCanvas();
  const links = useItemLinks();
  const notes = [...groups].sort(([, a], [, b]) => Number(!!b.changes?.changed) - Number(!!a.changes?.changed) || a.title.localeCompare(b.title));
  const [selected, select] = useState(initial || notes[0]?.[0]);
  const [error, setError] = useState('');
  const id = selected || notes[0]?.[0];
  const note = id && groups.get(id);
  if (!id || !note) return <Modal title="Verification reviews" onClose={close}>This note is no longer available for review.</Modal>;
  const { history, snapshot, changes } = note;
  const source = links?.items.find((i) => i.canvasId === canvasId && i.nodeId === id && !i.key);
  const last = history[0];
  const stale = changes?.changed;
  const empty = !note.total && !note.evidence;
  const save = () => {
    const node = nodesMap(doc).get(id);
    const pages = node && nodePages(node);
    if (!node || !pages || reviewChanges(snapshot, verification(nodeDisplayTitle(node), pages.toArray().map((p) => p.toString())).snapshot).changed) {
      setError('The note changed. Check the latest version before recording.');
      return;
    }
    try {
      writeReview(canvasId, id, snapshot);
      setError('');
      announce('Review recorded for ' + note.title);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not record this review.');
    }
  };
  return <Modal title="Verification reviews" width={720} className="lk-reviews" onClose={close}>
    <div className="lk-review-heading">
      {notes.length === 1 ? <strong>{note.title}</strong> :
        <select aria-label="Note to review" data-autofocus value={id} onChange={(e) => { select(e.target.value); setError(''); }}>
          {notes.map(([key, n]) => <option key={key} value={key}>{n.title}{n.changes?.changed ? ' · Needs review' : ''}</option>)}
        </select>}
      <ReviewState reviewed={!!last} changed={stale} />
    </div>
    <div className="lk-review-compare">
      {last && stale && <section className="review-before">
        <h3 className="review-caption"><FileClock size={15} aria-hidden />Last review</h3>
        <small>{reviewer(last)}</small>
        <ReviewLines snapshot={last.snapshot} changed={changes.before} />
      </section>}
      <section>
        <h3 className="review-caption"><FileCheck2 size={15} aria-hidden />Current</h3>
        <ReviewFacts {...note} />
        <ReviewLines snapshot={snapshot} changed={changes?.after} />
      </section>
    </div>
    {error && <div role="alert">{error}</div>}
    {readOnly && <small>Only editors can record reviews.</small>}
    <div className="lk-review-actions">
      <button className="btn" onClick={() => { close(); read(id); }}><BookOpen size={15} />Read note</button>
      {source && <button className="btn" onClick={() => { close(); showImpact({ ...source, fromReview: true }); }}><GitBranch size={15} />Trace impact</button>}
      <button className="btn primary" {...intent('create')} disabled={readOnly || empty || (!!last && !stale)} onClick={save}>
        <ClipboardCheck size={15} />Record review
      </button>
    </div>
    {!!history.length && <div role="group" aria-label="Review history" className="lk-review-history">
      <h3>Review history</h3>
      {history.map((r) => <details key={r.id}>
        <summary>{reviewer(r)}
          <ReviewFacts checked={r.snapshot.checks.filter((c) => c.checked).length} total={r.snapshot.checks.length} evidence={r.snapshot.evidence.length} />
        </summary>
        <ReviewLines snapshot={r.snapshot} />
      </details>)}
    </div>}
  </Modal>;
}
