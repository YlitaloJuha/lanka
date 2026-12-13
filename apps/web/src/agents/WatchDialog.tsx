// "Watch with an agent": which of your agents follows which projects, what it tells you about, how often it may wake,
// quiet hours. It runs in Claude Code with /lanka:listen (the token's ring).

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { WATCH_KINDS, WATCH_LABELS, WATCH_SETTLE, WATCH_WAKES, type WatchKind, type WatchSub } from '@lanka/core';
import { api } from '../api.ts';
import { useProjects } from '../data/library.ts';
import { askConfirm } from '../ui/confirm.tsx';
import { announce } from '../ui/announce.ts';
import { Field } from '../ui/Field.tsx';
import { Modal } from '../ui/Modal.tsx';
import { Listening } from './AskThread.tsx';
import { useAgents } from '../account/tokens.ts';

interface Props {
  subs: WatchSub[];
  allowed: boolean;
  /** Opened from a canvas: its project, ticked. */
  project?: string;
  onClose(): void;
  onChanged(): void;
  onTokens(): void;
  /** Opens Connect Claude Code. */
  onSetup?(): void;
}

export function WatchDialog({ subs, allowed, project, onClose, onChanged, onTokens, onSetup }: Props) {
  const { agents } = useAgents(true);
  const all = useProjects();
  const projects = useMemo(() => all.filter((p) => p.myRole), [all]);
  const [tokenId, setTokenId] = useState(subs[0]?.tokenId ?? '');
  const sub = subs.find((s) => s.tokenId === tokenId);
  // A new watch starts on this canvas's project; a watch you have keeps its own
  const [follow, setFollow] = useState<string[]>(sub ? sub.projects : project ? [project] : []);
  const [kinds, setKinds] = useState<WatchKind[]>(sub?.kinds ?? [...WATCH_KINDS]);
  const [maxWakes, setMaxWakes] = useState(sub?.maxWakes ?? 20);
  const [settleMin, setSettleMin] = useState(sub?.settleMin ?? 10);
  const [quietOn, setQuietOn] = useState(!!sub?.quiet);
  const [from, setFrom] = useState(sub?.quiet?.split('-')[0] ?? '19:00');
  const [to, setTo] = useState(sub?.quiet?.split('-')[1] ?? '07:00');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  // A project whose owners turned watching off can't be followed, or the watch couldn't be saved
  useEffect(() => {
    const off = (id: string) => !!projects.find((p) => p.id === id)?.watchOff;
    setFollow((f) => (f.some(off) ? f.filter((id) => !off(id)) : f));
  }, [projects]);
  // The first agent, once they load
  useEffect(() => {
    if (!tokenId && agents?.length) setTokenId((t) => t || agents[0]!.id);
  }, [agents, tokenId]);
  // Picking another agent shows its watch
  useEffect(() => {
    const s = subs.find((x) => x.tokenId === tokenId);
    if (!s) return;
    setFollow(s.projects);
    setKinds(s.kinds);
    setMaxWakes(s.maxWakes);
    setSettleMin(s.settleMin);
    setQuietOn(!!s.quiet);
    if (s.quiet) {
      setFrom(s.quiet.split('-')[0]!);
      setTo(s.quiet.split('-')[1]!);
    }
  }, [tokenId, subs, project]);

  const agent = agents?.find((a) => a.id === tokenId);
  const toggle = <T,>(list: T[], v: T, on: boolean) => (on ? [...new Set([...list, v])] : list.filter((x) => x !== v));

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await api.saveWatch({ tokenId, projects: follow, kinds, settleMin, maxWakes, quiet: quietOn ? `${from}-${to}` : null });
      announce(`${agent?.name ?? 'Your agent'} now watches for you`);
      onChanged();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const stop = async () => {
    if (!sub || !(await askConfirm(`Stop ${sub.agentName} watching? Its reports stay.`, { ok: 'Stop watching' }))) return;
    try {
      await api.stopWatch(sub.id);
      onChanged();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  if (!allowed)
    return (
      <Modal title="Watch with an agent" onClose={onClose}>
        <p>Watching agents are off for this Lanka.</p>
      </Modal>
    );

  return (
    <Modal title="Watch with an agent" onClose={onClose} width={560}>
      <form className="stack watch-form" onSubmit={save}>
        {agents && agents.length === 0 ? (
          <p>
            You have no agents yet.{' '}
            <button type="button" className="link" onClick={onTokens}>
              Make an API token
            </button>{' '}
            first.
          </p>
        ) : (
          <div className="watch-agent">
            <Field label="Agent">
              <select value={tokenId} onChange={(e) => setTokenId(e.target.value)} data-autofocus>
                {agents?.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                    {a.readOnly ? ' (read and comment)' : ''}
                  </option>
                ))}
              </select>
            </Field>
            <Listening agent={agent} />
          </div>
        )}
        <fieldset className="watch-set">
          <legend>Follow</legend>
          {projects?.length === 0 && <p className="muted small">You're in no projects yet.</p>}
          {projects?.map((p) => (
            <label key={p.id} className="check" title={p.watchOff ? 'Its owners turned watching agents off' : undefined}>
              <input type="checkbox" checked={follow.includes(p.id)} disabled={!!p.watchOff} onChange={(e) => setFollow((f) => toggle(f, p.id, e.target.checked))} />
              {p.name}
              {p.watchOff && <span className="muted small"> · watching is off here</span>}
            </label>
          ))}
        </fieldset>
        <fieldset className="watch-set">
          <legend>Tell me about</legend>
          {WATCH_KINDS.map((k) => (
            <label key={k} className="check">
              <input type="checkbox" checked={kinds.includes(k)} onChange={(e) => setKinds((list) => toggle(list, k, e.target.checked))} />
              {WATCH_LABELS[k]}
            </label>
          ))}
        </fieldset>
        <div className="watch-row">
          <Field label="Wake at most">
            <select value={maxWakes} onChange={(e) => setMaxWakes(Number(e.target.value))}>
              {WATCH_WAKES.map((n) => (
                <option key={n} value={n}>
                  {n} times a day
                </option>
              ))}
            </select>
          </Field>
          <Field label="Wait after edits settle">
            <select value={settleMin} onChange={(e) => setSettleMin(Number(e.target.value))}>
              {[...new Set([...WATCH_SETTLE, settleMin])].sort((a, b) => a - b).map((n) => (
                <option key={n} value={n}>
                  {n === 0 ? 'No wait' : `${n} min`}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="watch-row">
          <label className="check">
            <input type="checkbox" checked={quietOn} onChange={(e) => setQuietOn(e.target.checked)} />
            Quiet hours
          </label>
          <input type="time" value={from} disabled={!quietOn} onChange={(e) => setFrom(e.target.value)} aria-label="Quiet from" />
          <span aria-hidden>–</span>
          <input type="time" value={to} disabled={!quietOn} onChange={(e) => setTo(e.target.value)} aria-label="Quiet until" />
        </div>
        <ul className="watch-notes">
          <li>
            It runs in your Claude Code with <code>/lanka:listen</code>, in a window you keep open.
            {onSetup && (
              <>
                {' '}
                <button type="button" className="link" onClick={onSetup}>
                  Connect AI
                </button>
              </>
            )}
          </li>
          <li>Canvas text goes to Claude under this agent's account.</li>
          <li>People on these canvases see that it watches (an eye beside their names).</li>
        </ul>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-foot">
          {sub && (
            <button type="button" className="btn foot-start" onClick={() => void stop()}>
              Stop watching
            </button>
          )}
          <button className="btn primary" disabled={busy || !tokenId || !follow.length || !kinds.length}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}
