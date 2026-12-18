// An agent's turn in a chat, as initd shows Claude Code's: the steps it took folded into one line that opens, answered
// permission prompts as one line each, a quiet footer (time · duration · cost or tokens), and what it changed as a card.

import { useId, useState } from 'react';
import { Check, ChevronDown, ChevronRight, CircleCheck, CircleMinus, FileText, Hand, StickyNote, X } from 'lucide-react';
import { costText, durationText, modelName, runFactsText, stepsLine, tokensText, type AgentApproval, type AgentRunFacts } from '@lanka/core';
import { Detail, DetailCard, WhenCard } from '../ui/Detail.tsx';
import { visibleRequest } from './ApprovalCard.tsx';
import { formatClock } from '../ui/dates.ts';

export function elapsed(ms: number) {
  const secs = Math.max(0, Math.round(ms / 1000));
  return secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${secs % 60}s`;
}

/** Keep the duration even when the CLI reports no tool calls. */
export function StepsLine({ run }: { run: AgentRunFacts }) {
  const [open, setOpen] = useState(false);
  const list = useId();
  const steps = run.steps ?? [];
  const duration = `Worked for ${elapsed(run.ms)}`;
  if (!steps.length) return run.ms > 0 ? <div className="chat-steps">{duration}</div> : null;
  const failed = steps.some((s) => s.failed);
  const line = stepsLine(run);
  return (
    <div className={`chat-steps ${open ? 'is-open' : ''}`}>
      <button type="button" className="chat-steps-line" title={line} aria-expanded={open} aria-controls={list} onClick={() => setOpen((o) => !o)}>
        {failed ? <X size={13} className="chat-mark is-failed" aria-hidden /> : null}
        <span>{run.ms ? duration : line}{failed && run.ms ? ' · Step failed' : ''}</span>
        {open ? <ChevronDown size={13} aria-hidden className="chat-steps-chevron" /> : <ChevronRight size={13} aria-hidden className="chat-steps-chevron" />}
      </button>
      {open && (
        <ol id={list} className="chat-steps-list" aria-label="Steps">
          {steps.map((s, i) => (
            <li key={i} className={s.failed ? 'is-failed' : undefined}>
              {s.failed ? <X size={12} className="chat-mark is-failed" aria-label="Failed" /> : <Check size={12} className="chat-mark" aria-label="Done" />}
              <span className="chat-step-tool">{s.tool}</span>
              {s.target && <span className="chat-step-target">{s.target}</span>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

const APPROVAL_WORDS = { allowed: 'Allowed', denied: 'Denied', expired: 'Not answered' } as const;

/** An answered permission prompt: "✓ Allowed Bash · npm test", opening to what it asked in full. */
export function ApprovalRow({ approval: a }: { approval: AgentApproval }) {
  const [open, setOpen] = useState(false);
  if (a.state === 'waiting') return null;
  const words = APPROVAL_WORDS[a.state];
  const detail = a.detail && a.detail !== '{}' ? visibleRequest(a.detail) : undefined;
  const Icon = a.state === 'allowed' ? CircleCheck : a.state === 'denied' ? Hand : CircleMinus;
  return (
    <div className={`chat-approval-row is-${a.state}`}>
      <button type="button" className="chat-approval-line" aria-expanded={detail ? open : undefined} disabled={!detail} onClick={() => setOpen((o) => !o)}>
        <Icon size={13} className="chat-mark" aria-hidden />
        <span>
          {words} <b>{visibleRequest(a.tool)}</b>
          {detail && <span className="chat-step-target"> · {detail.split('\n')[0]}</span>}
        </span>
        {detail && (open ? <ChevronDown size={13} aria-hidden className="chat-steps-chevron" /> : <ChevronRight size={13} aria-hidden className="chat-steps-chevron" />)}
      </button>
      {open && detail && <pre className="chat-approval-detail">{detail}</pre>}
    </div>
  );
}

/** "18:17 · 3 min 12 s · $0.06": the facts in full in its popover. */
export function TurnFooter({ at, run, extra }: { at: string; run?: AgentRunFacts; extra?: string[] }) {
  const parts = [formatClock(at), ...(run ? [durationText(run.ms)] : []), ...(run?.costUsd ? [costText(run.costUsd)] : run?.tokens ? [tokensText(run.tokens)] : []), ...(extra ?? [])];
  const rows: [string, string][] = run
    ? [
        ...(run.model ? ([['Model', modelName(run.model)]] as [string, string][]) : []),
        ['Took', runFactsText(run)],
        ...(run.costUsd ? ([['At list prices', `${costText(run.costUsd)} (an estimate, not a bill)`]] as [string, string][]) : []),
      ]
    : [];
  return (
    <span className={extra?.length ? 'chat-time has-flags' : 'chat-time'}>
      <Detail tip={run ? <DetailCard title="This answer" aside={formatClock(at)} rows={rows} /> : <WhenCard at={at} />} tabbable>
        {parts.join(' · ')}
      </Detail>
    </span>
  );
}

/** "2 notes changed +14 −3", a row per note or file. */
export function ChangesCard({ run }: { run: AgentRunFacts }) {
  const changes = run.changes ?? [];
  if (!changes.length) return null;
  const added = changes.reduce((n, c) => n + c.added, 0);
  const removed = changes.reduce((n, c) => n + c.removed, 0);
  const notes = changes.filter((c) => c.kind === 'note').length;
  const files = changes.length - notes;
  const what = [...(notes ? [`${notes} note${notes === 1 ? '' : 's'}`] : []), ...(files ? [`${files} file${files === 1 ? '' : 's'}`] : [])].join(' and ');
  return (
    <section className="chat-changes" aria-label={`${what} changed`}>
      <p className="chat-changes-head">
        <b>{what} changed</b>
        <Counts added={added} removed={removed} />
      </p>
      <ul>
        {changes.map((c, i) => (
          <li key={i}>
            {c.kind === 'note' ? <StickyNote size={13} aria-label="Note" /> : <FileText size={13} aria-label="File" />}
            <span className="chat-change-name">{c.name}</span>
            <Counts added={c.added} removed={c.removed} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Counts({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="chat-counts" aria-label={`${added} lines added, ${removed} removed`}>
      <span className="is-added">+{added}</span> <span className="is-removed">−{removed}</span>
    </span>
  );
}
