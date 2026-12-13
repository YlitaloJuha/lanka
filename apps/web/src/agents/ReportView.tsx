// The Agents panel, one report from a watching agent: who wrote it and when, the text (Markdown, rendered safely),
// the notes it is about, and what you can do: show them, ask about them, post it as your comment, mute that canvas.

import { useEffect, useState } from 'react';
import { BellOff, Eye, MessageSquare, SquarePen } from 'lucide-react';
import type { AgentReport, WatchSub } from '@lanka/core';
import { api } from '../api.ts';
import { PaneHead } from './PaneHead.tsx';
import { Markdown } from '../markdown/Markdown.tsx';
import { announce } from '../ui/announce.ts';
import { Pill } from '../ui/Pill.tsx';
import { When } from '../ui/Detail.tsx';

interface Props {
  report: AgentReport;
  sub?: WatchSub;
  projectNames: (ids: string[]) => string;
  onBack(): void;
  onOpenCanvas(id: string, node?: string): void;
  onAsk(): void;
  reload(): void;
}

export function ReportView({ report: r, sub, projectNames, onBack, onOpenCanvas, onAsk, reload }: Props) {
  const [error, setError] = useState<string>();
  const first = r.refs[0];

  // Opening it reads it
  useEffect(() => {
    if (!r.read) void api.readReports([r.id]).then(reload, () => {});
  }, [r.id, r.read, reload]);

  const post = async () => {
    setError(undefined);
    try {
      await api.postReport(r.id);
      announce('Posted as a comment on the note');
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const mute = async () => {
    if (!sub || !first) return;
    try {
      await api.patchWatch(sub.id, { mute: first.canvasId });
      announce(`${first.canvasTitle ?? 'That canvas'} muted: the agent leaves it out`);
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const muted = !!first && !!sub?.muted.includes(first.canvasId);

  return (
    <div className="conv report">
      <PaneHead title={r.title} onBack={onBack} />
      <div className="report-body">
        <p className="report-meta">
          <Eye size={13} aria-hidden /> {r.agentName}
          {sub ? `, watching ${projectNames(sub.projects)}` : ''} · <When at={r.at} what="Reported" />
          {r.importance === 'important' && <Pill tone="warn">Important</Pill>}
        </p>
        <h2 className="report-title">{r.title}</h2>
        <div className="md report-text">
          <Markdown source={r.body} />
        </div>
        {r.refs.length > 0 && (
          <ul className="report-refs" aria-label="About">
            {r.refs.map((ref, i) => (
              <li key={i}>
                <button className="link" onClick={() => onOpenCanvas(ref.canvasId, ref.nodeId)}>
                  {ref.canvasTitle ?? 'A canvas'}
                  {ref.label ? ` › ${ref.label}` : ''}
                </button>
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p className="form-error small" role="alert">
            {error}
          </p>
        )}
        <div className="report-actions">
          {first && (
            <button className="btn small" onClick={() => onOpenCanvas(first.canvasId, first.nodeId)}>
              <Eye size={13} /> Show on canvas
            </button>
          )}
          {first && (
            <button
              className="btn small"
              onClick={() => {
                onOpenCanvas(first.canvasId, first.nodeId);
                onAsk();
              }}
            >
              <SquarePen size={13} /> Ask about this
            </button>
          )}
          {first?.nodeId && (
            <button data-intent="send" className="btn small" onClick={() => void post()}>
              <MessageSquare size={13} /> Post as a comment
            </button>
          )}
          {first && sub && !muted && (
            <button className="btn small ghost" onClick={() => void mute()} title={`The agent leaves ${first.canvasTitle ?? 'this canvas'} out from now on`}>
              <BellOff size={13} /> Mute this canvas
            </button>
          )}
        </div>
        <p className="report-note">Only you see this. Posting puts it there as you, marked as from your watching agent.</p>
      </div>
    </div>
  );
}
