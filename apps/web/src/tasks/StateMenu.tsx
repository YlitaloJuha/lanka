// Spec tracking on the canvas: the fields (state, owner, dates; priority, estimate, labels, milestones, parent, blockers and
// repo files), the menu that holds them for notes and files, and the note header's chips and owner avatar. Diagram shapes
// reuse the fields in their popover.

import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Check, CircleDashed, CircleDot, FileCode, Plus, TriangleAlert, X } from 'lucide-react';
import {
  MAX_BLOCKERS,
  MAX_FILES,
  HOURS_PER_DAY,
  childProgress,
  dueShown,
  MAX_LABEL,
  MAX_LABELS,
  MILESTONE_KINDS,
  MILESTONE_KIND_LABELS,
  PRIORITY_LABELS,
  findMilestone,
  TRACK_PRIORITIES,
  TRACK_STATES,
  stateLabel,
  isTrackState,
  linkKey,
  nodesMap,
  ownerOf,
  ownerToken,
  setNodeTrack,
  todayIso,
  trackDate,
  estimateText,
  parseEstimate,
  trackEstimate,
  trackFiles,
  trackLabel,
  trackLabels,
  trackMilestones,
  trackPriority,
  trackRef,
  trackRefs,
  type ItemMilestone,
  type Milestone,
  type RepoFileInfo,
  type MilestoneKind,
  type NodeMap,
  type TrackPatch,
  type TrackPriority,
  type TrackState,
  type EstimateUnit,
} from '@lanka/core';
import { api } from '../api.ts';
import { onHint } from '../data/me.ts';
import { PersonPicker } from '../ui/PersonPicker.tsx';
import { useShell, useSharedProject } from '../shell/context.tsx';
import { formatDue, relativeTime } from '../ui/dates.ts';
import { useRepoContext } from '../ui/RepoChip.tsx';
import { CodeContext } from './useCode.ts';
import { PathIcon, PathText, RepoPathInput } from './RepoPathField.tsx';
import { PersonAvatar } from '../ui/PersonAvatar.tsx';
import { BlockedChip, PriorityIcon, ProgressChip, StateIcon, TrackCard, lookLabel, priorityText, stateLook, trackSummary, type StateLook } from '../ui/StateBadge.tsx';
import { Detail } from '../ui/Detail.tsx';
import { PersonCard } from '../ui/PersonAvatar.tsx';
import { ItemGitButton } from './ItemGitDialog.tsx';
import { usePopover } from '../ui/usePopover.ts';
import { TRACK_NODE, useCanvas } from '../editor/canvas-context.ts';
import { useCanvasPeople } from '../ui/people.ts';
import { knownLabels, pickable, refTo, useItemLinks, useItemRelations, type ItemLinks, type LinkedItem } from './useItemLinks.ts';
import { useItemVotes } from './useVotes.ts';
import { VoteButton } from './VoteButton.tsx';
import { pop, useBump } from '../motion.ts';
import { markStep } from '../shell/onboarding.ts';
import { stateSound } from '../notifications/sound.ts';
import { useMilestones } from './useMilestones.ts';

export interface Facts {
  state?: TrackState;
  start?: string;
  due?: string;
  owner?: string;
  priority?: TrackPriority;
  estimate?: number;
  labels?: string[];
  milestones?: string[];
  parent?: string;
  blockedBy?: string[];
  files?: string[];
}

/** A note's or file's facts from its node map. */
export function factsOf(node: NodeMap): Facts {
  const state = node.get('state');
  const start = trackDate(node.get('start'));
  const due = trackDate(node.get('due'));
  const owner = node.get('owner');
  const priority = trackPriority(node.get('priority'));
  const estimate = trackEstimate(node.get('estimate'));
  const labels = trackLabels(node.get('labels'));
  const milestones = trackMilestones(node.get('milestones'));
  const parent = trackRef(node.get('parent'));
  const blockedBy = trackRefs(node.get('blockedBy'));
  const files = trackFiles(node.get('files'));
  return {
    ...(isTrackState(state) ? { state } : {}),
    ...(start ? { start } : {}),
    ...(due ? { due } : {}),
    ...(typeof owner === 'string' && owner.trim() ? { owner } : {}),
    ...(priority ? { priority } : {}),
    ...(estimate !== undefined ? { estimate } : {}),
    ...(labels ? { labels } : {}),
    ...(milestones ? { milestones } : {}),
    ...(parent ? { parent } : {}),
    ...(blockedBy ? { blockedBy } : {}),
    ...(files ? { files } : {}),
  };
}

/** Which items the fields are for: one note (or shape: `key`), or several notes at once. */
export interface TrackSelf {
  nodes: string[];
  key: string;
}

/** A date field with its clear button. */
function DateField({ label, value, hint, onSet }: { label: 'Start' | 'Due'; value?: string; hint?: string; onSet(day: string | null): void }) {
  return (
    <div className="lk-track-due">
      <input type="date" value={value ?? ''} aria-label={`${label} date`} title={hint} onChange={(e) => onSet(e.target.value || null)} />
      {value ? (
        <button type="button" className="icon" aria-label={`No ${label.toLowerCase()} date`} title={`No ${label.toLowerCase()} date`} onClick={() => onSet(null)}>
          <X size={13} />
        </button>
      ) : (
        <span className="lk-track-date-gap" />
      )}
    </div>
  );
}

/** State buttons, the owner (pick, assign to me, none) and the start and due dates. */
export function TrackFields({
  facts,
  onSet,
  autoFocus = false,
  self,
  item,
}: {
  facts: Facts;
  onSet(patch: TrackPatch): void;
  autoFocus?: boolean;
  /** The items being tracked: parents and blockers are written from them and never name them. */
  self?: TrackSelf;
  /** The item, for an issue or a branch on the project's linked repository. */
  item?: { nodeId: string; shape?: string };
}) {
  const shared = useSharedProject();
  const [changingOwner, setChangingOwner] = useState(false);
  /** Typing a name: someone else setting the owner meanwhile doesn't take the field away. */
  const [typingOwner, setTypingOwner] = useState(false);
  const ownerRow = useRef<HTMLDivElement>(null);
  const refocusOwner = useRef(false);
  // The control that had focus is gone after a pick or a clear: the row takes it over
  useEffect(() => {
    if (!refocusOwner.current) return;
    refocusOwner.current = false;
    const next = ownerRow.current?.querySelector<HTMLElement>('.lk-track-owner-name, input');
    if (next instanceof HTMLInputElement) next.dataset.quiet = '1';
    next?.focus({ preventScroll: true });
  });
  const { canvasId, me } = useCanvas();
  const people = useCanvasPeople(canvasId);
  const owner = ownerOf(facts.owner);
  return (
    <div className="lk-track-fields">
      <div className="popover-label">State</div>
      <div className="lk-track-states" role="radiogroup" aria-label="State">
        {TRACK_STATES.map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={facts.state === s}
            className={`menu-item ${facts.state === s ? 'is-on' : ''}`}
            autoFocus={autoFocus && facts.state === s}
            onClick={() => onSet({ state: facts.state === s ? null : s })}
          >
            <StateIcon look={s} size={14} /> {stateLabel(s)}
          </button>
        ))}
      </div>
      {shared && <div className="popover-label">Assignee</div>}
      {/* One row, whichever it shows, so choosing someone doesn't move what's below */}
      {shared && <div className="lk-track-who" ref={ownerRow}>
        {owner && !changingOwner && !typingOwner ? (
          <div className="lk-track-owner">
            <button type="button" className="lk-track-owner-name" title="Choose another assignee" aria-label={`Assignee: ${owner.name}. Choose another`} onClick={() => setChangingOwner(true)}>
              <PersonAvatar id={owner.id ?? owner.name} name={owner.name} size={20} />
              <span>{owner.name}</span>
            </button>
            <button
              type="button"
              className="icon"
              aria-label="No assignee"
              title="No assignee"
              onClick={() => {
                refocusOwner.current = true;
                onSet({ owner: null });
              }}
            >
              <X size={13} />
            </button>
          </div>
        ) : (
          <div
            className="lk-track-pick"
            {...(owner ? { 'data-esc-own': true } : {})}
            onFocus={() => setTypingOwner(true)}
            onBlur={(e) => {
              if (e.currentTarget.contains(e.relatedTarget)) return;
              setTypingOwner(false);
              if (changingOwner) setChangingOwner(false);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Escape' || !owner) return;
              e.stopPropagation();
              refocusOwner.current = true;
              setTypingOwner(false);
              setChangingOwner(false);
            }}
          >
            <PersonPicker
              people={people}
              autoFocus={changingOwner}
              onPick={(p) => {
                refocusOwner.current = true;
                setTypingOwner(false);
                setChangingOwner(false);
                onSet({ owner: ownerToken(p) });
              }}
              label={owner ? 'Another assignee' : 'Assignee'}
            />
            {owner?.id !== me.id && (
              <button
                type="button"
                className="btn small"
                aria-label="Assign to me"
                title="Assign to me"
                onClick={() => {
                  refocusOwner.current = true;
                  setTypingOwner(false);
                  setChangingOwner(false);
                  onSet({ owner: ownerToken(me) });
                }}
              >
                Me
              </button>
            )}
          </div>
        )}
      </div>}
      <div className="popover-label">Start</div>
      <DateField label="Start" value={facts.start} hint={!facts.start && facts.state !== 'in-progress' ? 'In progress sets the start to today' : undefined} onSet={(start) => onSet({ start })} />
      <div className="popover-label">Due</div>
      <DateField label="Due" value={facts.due} onSet={(due) => onSet({ due })} />
      <PlanFields facts={facts} onSet={onSet} self={self ?? { nodes: [], key: '' }} />
      {item && (
        <div className="lk-track-span">
          <ItemGitButton canvasId={canvasId} {...item} />
        </div>
      )}
    </div>
  );
}

/** Priority, estimate, labels, milestones, the parent, blockers and repo files: folded until one is set. */
function PlanFields({ facts, onSet, self }: { facts: Facts; onSet(patch: TrackPatch): void; self: TrackSelf }) {
  const { canvasId } = useCanvas();
  const links = useItemLinks();
  const repo = useRepoContext();
  const code = useContext(CodeContext);
  const project = useShell().ctx.project;
  const unit = project?.estimateUnit ?? 'days';
  const milestones = useMilestones(project?.id).milestones;
  const from = self.nodes.length === 1 ? self.nodes[0] : undefined;
  const skip = new Set(self.nodes.map((nodeId) => linkKey({ canvasId, nodeId, key: self.key })));
  const resolve = (ref: string) => links?.index.resolve(ref, { canvasId, nodeId: from ?? '', key: self.key });
  const set = !!(facts.priority || facts.estimate !== undefined || facts.labels?.length || facts.milestones?.length || facts.parent || facts.blockedBy?.length || (repo && facts.files?.length));
  const [open, setOpen] = useState(set);
  const blockers = facts.blockedBy ?? [];
  return (
    <details className="lk-plan" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Priority, estimate and more</summary>
      <div className="lk-track-grid">
        <div className="popover-label">Priority</div>
        <div className="lk-plan-priority" role="radiogroup" aria-label="Priority">
          {TRACK_PRIORITIES.map((p) => (
            <button key={p} type="button" role="radio" aria-checked={facts.priority === p} className={`btn small ${facts.priority === p ? 'is-on' : ''}`} title={priorityText(p)} aria-label={PRIORITY_LABELS[p]} onClick={() => onSet({ priority: facts.priority === p ? null : p })}>
              <PriorityIcon priority={p} size={14} title={false} />
            </button>
          ))}
          <span className="lk-plan-value muted small">{facts.priority ? PRIORITY_LABELS[facts.priority] : 'None'}</span>
        </div>
        <div className="popover-label">Estimate</div>
        <EstimateField value={facts.estimate} unit={unit} onSet={(estimate) => onSet({ estimate })} />
        <div className="popover-label">Labels</div>
        <LabelsField labels={facts.labels ?? []} known={knownLabels(links)} onAsk={() => links && !links.project && links.loadProject()} onSet={(labels) => onSet({ labels: labels.length ? labels : null })} />
        <div className="popover-label">Milestone</div>
        <MilestoneFields
          names={facts.milestones ?? []}
          milestones={milestones}
          held={from ? links?.milestonesOf(from, self.key) : undefined}
          onSet={(names) => onSet({ milestones: names.length ? names : null })}
        />
        {links && (
          <>
            <div className="popover-label">Part of</div>
            <div className="lk-plan-stack">
              {facts.parent && <RefRow name={refName(facts.parent, resolve(facts.parent), canvasId)} item={resolve(facts.parent)} onRemove={() => onSet({ parent: null })} what="parent" />}
              <ItemPicker links={links} skip={skip} label={facts.parent ? 'Another parent' : 'The item this belongs to'} onPick={(i) => onSet({ parent: refTo(links, i, from) })} />
            </div>
            <div className="popover-label">Blocked by</div>
            <div className="lk-plan-stack">
              {blockers.map((ref) => (
                <RefRow key={ref} name={refName(ref, resolve(ref), canvasId)} item={resolve(ref)} onRemove={() => onSet({ blockedBy: blockers.length > 1 ? blockers.filter((r) => r !== ref) : null })} what="blocker" />
              ))}
              {blockers.length < MAX_BLOCKERS && (
                <ItemPicker
                  links={links}
                  skip={new Set([...skip, ...blockers.flatMap((r) => (resolve(r) ? [linkKey(resolve(r)!)] : []))])}
                  label="Add an item that must be done first"
                  onPick={(i) => onSet({ blockedBy: [...blockers, refTo(links, i, from)] })}
                />
              )}
            </div>
          </>
        )}
        {repo && (
          <>
            <div className="popover-label lk-plan-files-head">Files</div>
            <FilesField files={facts.files ?? []} changed={from ? code.items[`${from}/${self.key}`]?.changed : undefined} onSet={(files) => onSet({ files: files.length ? files : null })} />
          </>
        )}
      </div>
    </details>
  );
}

/** Each linked path's page on the host and newest commit, asked again when the board changes. */
function useFileInfo(canvasId: string, files: string[]): Map<string, RepoFileInfo> {
  const [info, setInfo] = useState(() => new Map<string, RepoFileInfo>());
  const key = files.join('\n');
  useEffect(() => {
    if (!key) return;
    let live = true;
    const load = () => void api.gitFileInfo(canvasId, key.split('\n')).then((r) => live && setInfo(new Map(r.files.map((f) => [f.path, f]))), () => {});
    load();
    const off = onHint('repo', load);
    return () => {
      live = false;
      off();
    };
  }, [canvasId, key]);
  return info;
}

/** A file changed this recently gets a dot; when exactly is in its title. */
const NEW_FILE_MS = 86_400_000;

/** Repo files and folders the item is about: paths from the repo suggested as you type (any path can be typed), each
 *  with how long ago it last changed and its page on the host. */
function FilesField({ files, changed, onSet }: { files: string[]; changed?: string[]; onSet(files: string[]): void }) {
  const { canvasId } = useCanvas();
  const host = useRepoContext()?.words.host ?? 'the host';
  const [now] = useState(() => Date.now());
  const info = useFileInfo(canvasId, files);
  const add = (f: string) => {
    if (files.includes(f) || files.length >= MAX_FILES) return;
    onSet([...files, f]);
  };
  return (
    <div className="pk pk-single lk-plan-files">
      {files.map((f) => {
        const i = info.get(f);
        const c = i?.commit;
        const late = changed?.includes(f);
        const about = [
          f,
          late && 'changed after the item was done',
          c ? `last changed ${relativeTime(c.at)} by ${c.author}: ${c.message}` : c === null ? 'not on the default branch' : i?.problem,
          i?.url && `opens on ${host}`,
        ]
          .filter(Boolean)
          .join(' · ');
        const label = <PathText path={f} />;
        return (
          <div key={f} className={`lk-plan-file ${late ? 'is-changed' : ''} ${c === null ? 'is-missing' : ''}`}>
            <PathIcon path={f} />
            {i?.url ? (
              <a className="lk-plan-file-path" href={i.url} target="_blank" rel="noopener noreferrer" title={about} aria-label={about}>
                {label}
              </a>
            ) : (
              <span className="lk-plan-file-path" title={about}>
                {label}
              </span>
            )}
            {late && <TriangleAlert size={12} className="lk-plan-file-warn" aria-label="Changed after done" />}
            {c && now - Date.parse(c.at) < NEW_FILE_MS && <span className="lk-plan-file-new" role="img" aria-label="Changed in the last day" />}
            <button type="button" className="icon" aria-label={`Remove the file ${f}`} title="Remove" onClick={() => onSet(files.filter((x) => x !== f))}>
              <X size={13} />
            </button>
          </div>
        );
      })}
      {files.length < MAX_FILES && <RepoPathInput canvasId={canvasId} label="Add a file or folder" placeholder="Add a file or folder…" skip={files} onPick={add} />}
    </div>
  );
}

/** The item's milestone: a select of the project's open ones (and the item's own even when closed); a name no milestone
 *  has can only be removed; one taken from the parent shows as such. */
function MilestoneFields({ names, milestones, held, onSet }: { names: string[]; milestones: Milestone[]; held?: ItemMilestone[]; onSet(names: string[]): void }) {
  const own = names.map((n) => ({ n, m: findMilestone(milestones, n) }));
  const kinds = MILESTONE_KINDS.filter((k) => milestones.some((m) => m.kind === k) || own.some((x) => x.m?.kind === k));
  const pick = (kind: MilestoneKind, id: string) => {
    const keep = own.filter((x) => x.m?.kind !== kind).map((x) => x.n);
    const to = milestones.find((m) => m.id === id);
    onSet(to ? [...keep, to.name] : keep);
  };
  if (!kinds.length && !names.length) return <p className="muted small lk-plan-none">None yet: make them on the Overview page.</p>;
  return (
    <div className="lk-plan-milestones">
      {kinds.map((kind) => {
        const mine = own.find((x) => x.m?.kind === kind)?.m;
        const via = !mine ? held?.find((h) => h.kind === kind && h.via) : undefined;
        const options = milestones.filter((m) => m.kind === kind && (m.state !== 'closed' || m.id === mine?.id));
        return (
          <label key={kind} className="lk-plan-milestone">
            <select value={mine?.id ?? ''} onChange={(e) => pick(kind, e.target.value)} aria-label={MILESTONE_KIND_LABELS[kind]}>
              <option value="">{via ? `From its parent: ${via.name}` : 'None'}</option>
              {options.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.state === 'closed' ? ' (closed)' : ''}
                </option>
              ))}
            </select>
          </label>
        );
      })}
      {own
        .filter((x) => !x.m)
        .map(({ n }) => (
          <div key={n} className="lk-plan-ref is-missing">
            <CircleDashed size={13} className="lk-state-icon is-none" aria-hidden />
            <span className="lk-plan-ref-name" title={`${n}: no milestone of this project has this name`}>
              {n}
            </span>
            <button type="button" className="icon" aria-label={`Remove the milestone ${n}`} title="Remove" onClick={() => onSet(names.filter((x) => x !== n))}>
              <X size={13} />
            </button>
          </div>
        ))}
    </div>
  );
}

/** "Checkout", or "Checkout (Other canvas)" for an item elsewhere; the ref itself when it names nothing you can open. */
function refName(ref: string, item: LinkedItem | undefined, canvasId: string): string {
  if (!item) return ref;
  return item.canvasId === canvasId || !item.canvasTitle ? item.label : `${item.label} (${item.canvasTitle})`;
}

/** A parent or blocker with its state and a remove button. */
function RefRow({ name, item, onRemove, what }: { name: string; item?: LinkedItem; onRemove(): void; what: string }) {
  const look = item && stateLook(item);
  return (
    <div className={`lk-plan-ref ${item ? '' : 'is-missing'}`}>
      {look ? <StateIcon look={look} size={13} /> : <CircleDashed size={13} className="lk-state-icon is-none" aria-hidden />}
      <span className="lk-plan-ref-name" title={item ? name : `${name}: no item you can open has this ref`}>
        {name}
      </span>
      <button type="button" className="icon" aria-label={`Remove the ${what} ${name}`} title={`Remove the ${what}`} onClick={onRemove}>
        <X size={13} />
      </button>
    </div>
  );
}

/** Hours or days as typed, kept in the project's unit; saved on Enter or when the field loses focus. */
function EstimateField({ value, unit, onSet }: { value?: number; unit: EstimateUnit; onSet(n: number | null): void }) {
  const shown = value === undefined ? '' : estimateText(value, unit);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const save = () => {
    const t = text.trim();
    if (!t) return value !== undefined && onSet(null);
    if (t === shown) return;
    const typed = parseEstimate(t, unit);
    const n = typed === undefined ? undefined : trackEstimate(typed);
    if (n === undefined) return setText(shown);
    if (n !== value) onSet(n);
    else setText(shown);
  };
  return (
    <div className="lk-track-due">
      <input
        value={text}
        aria-label="Estimate"
        title={`Hours or days: 4h, 2d. A number alone counts ${unit}. A day is ${HOURS_PER_DAY} hours.`}
        placeholder="4h or 2d"
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), save())}
      />
      {value !== undefined ? (
        <button type="button" className="icon" aria-label="No estimate" title="No estimate" onClick={() => onSet(null)}>
          <X size={13} />
        </button>
      ) : (
        <span className="lk-track-date-gap" />
      )}
    </div>
  );
}

/** The item's labels as chips, and the picker that edits them. */
function LabelsField({ labels, known, onAsk, onSet }: { labels: string[]; known: string[]; onAsk(): void; onSet(labels: string[]): void }) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    setTimeout(() => opener.current?.focus({ preventScroll: true }), 0);
  };
  return (
    <div className="lk-plan-labels">
      <div className="pk-row lk-label-row">
        {labels.map((l) => (
          <span key={l} className="pk-chip">
            {l}
            <button type="button" className="icon" aria-label={`Remove the label ${l}`} title="Remove" onClick={() => onSet(labels.filter((x) => x !== l))}>
              <X size={11} />
            </button>
          </span>
        ))}
        {!open && (
          <button
            ref={opener}
            type="button"
            className="btn small ghost"
            aria-haspopup="listbox"
            aria-expanded={false}
            onClick={() => {
              onAsk();
              setOpen(true);
            }}
          >
            {labels.length ? 'Edit labels' : 'Add labels'}
          </button>
        )}
      </div>
      {open && <LabelPicker labels={labels} known={known} onSet={onSet} onClose={close} />}
    </div>
  );
}

const byName = (list: string[]) => {
  const seen = new Map<string, string>();
  for (const l of list) if (!seen.has(l.toLowerCase())) seen.set(l.toLowerCase(), l);
  return [...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }));
};

/**
 * The label picker: focused on its search, every label by name (picking never moves a row), Enter toggles the active
 * one, and a search no label matches can be made a label.
 */
function LabelPicker({ labels, known, onSet, onClose }: { labels: string[]; known: string[]; onSet(labels: string[]): void; onClose(): void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [made, setMade] = useState<string[]>([]);
  const listId = useId();
  const list = useRef<HTMLUListElement>(null);
  // The order is by name over every label it has seen, so a pick or an unpick leaves each row where it was
  const seen = useRef<string[]>([]);
  seen.current = byName([...seen.current, ...known, ...labels, ...made]);
  const has = (l: string) => labels.some((x) => x.toLowerCase() === l.toLowerCase());
  const q = query.trim();
  const shown = seen.current.filter((l) => !q || l.toLowerCase().includes(q.toLowerCase()));
  const fresh = trackLabel(q);
  const canMake = !!fresh && !seen.current.some((l) => l.toLowerCase() === fresh.toLowerCase());
  const rows: { label: string; make?: true }[] = [...shown.map((label) => ({ label })), ...(canMake ? [{ label: fresh, make: true as const }] : [])];
  const at = rows.length ? Math.min(active, rows.length - 1) : -1;
  const full = labels.length >= MAX_LABELS;
  const toggle = (row: { label: string; make?: true }) => {
    if (row.make) {
      if (full) return;
      setMade((m) => [...m, row.label]);
      setQuery('');
      onSet([...labels, row.label]);
      return;
    }
    if (has(row.label)) onSet(labels.filter((x) => x.toLowerCase() !== row.label.toLowerCase()));
    else if (!full) onSet([...labels, row.label]);
  };
  useLayoutEffect(() => {
    const el = list.current;
    const row = el?.children[at] as HTMLElement | undefined;
    if (!el || !row) return;
    if (row.offsetTop < el.scrollTop) el.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > el.scrollTop + el.clientHeight) el.scrollTop = row.offsetTop + row.offsetHeight - el.clientHeight;
  }, [at]);
  return (
    <div
      className="pk lk-label-picker"
      data-esc-own
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) onClose();
      }}
    >
      <div className="pk-field">
        <input
          className="bare"
          role="combobox"
          aria-label="Search labels"
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={at >= 0 ? `${listId}-${at}` : undefined}
          placeholder={full ? `Up to ${MAX_LABELS} labels` : 'Search or make a label…'}
          maxLength={MAX_LABEL}
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (rows.length) setActive((a) => (Math.min(a, rows.length - 1) + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              if (at >= 0) toggle(rows[at]!);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              onClose();
            }
          }}
        />
      </div>
      <ul ref={list} id={listId} role="listbox" aria-multiselectable="true" aria-label="Labels" className="pk-list lk-label-list" onMouseDown={(e) => e.preventDefault()}>
        {!rows.length && (
          <li className="pk-none" role="presentation">
            {q ? 'Not a label: too long' : 'No labels yet: type one'}
          </li>
        )}
        {rows.map((row, i) => (
          <li
            key={row.make ? `+${row.label}` : row.label}
            data-intent={row.make ? 'create' : undefined}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={row.make ? false : has(row.label)}
            className={i === at ? 'is-on' : ''}
            onClick={() => toggle(row)}
            onMouseMove={() => i !== at && setActive(i)}
          >
            {row.make ? (
              <>
                <Plus size={13} aria-hidden className="lk-label-check" />
                <span>
                  Create label <b className="lk-label">{row.label}</b>
                </span>
              </>
            ) : (
              <>
                <span className={`lk-label-check ${has(row.label) ? 'is-picked' : ''}`} aria-hidden>
                  {has(row.label) && <Check size={12} />}
                </span>
                <span className="lk-label">{row.label}</span>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

const MAX_ITEMS = 8;

/** Pick a tracked item: this canvas's, ones its refs name elsewhere, and the project's (loaded when the field is used). */
function ItemPicker({ links, skip, label, onPick }: { links: ItemLinks; skip: Set<string>; label: string; onPick(i: LinkedItem): void }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const q = query.trim().toLowerCase();
  const options = pickable(links, skip)
    .filter((i) => !q || `${i.label} ${i.canvasTitle ?? ''}`.toLowerCase().includes(q))
    // This canvas first
    .sort((a, b) => Number(a.canvasId !== links.canvasId) - Number(b.canvasId !== links.canvasId))
    .slice(0, MAX_ITEMS);
  const shown = open && options.length > 0;
  const at = Math.min(active, options.length - 1);
  const pick = (i: LinkedItem) => {
    setQuery('');
    setOpen(false);
    onPick(i);
  };
  return (
    <div className="pk pk-single">
      <div className="pk-field">
        <input
          className="bare"
          role="combobox"
          aria-label={label}
          aria-expanded={shown}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={shown ? `${listId}-${at}` : undefined}
          placeholder="Type an item's name…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onFocus={() => {
            setOpen(true);
            if (!links.project) links.loadProject();
          }}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setOpen(true);
              if (options.length) setActive((a) => (Math.min(a, options.length - 1) + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
            } else if (e.key === 'Enter' && shown) {
              e.preventDefault();
              pick(options[at]!);
            } else if (e.key === 'Escape' && shown) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            }
          }}
        />
      </div>
      {shown && (
        <ul id={listId} role="listbox" className="pk-list" aria-label="Tracked items">
          {options.map((i, n) => {
            const look = stateLook(i);
            return (
              <li
                key={linkKey(i)}
                id={`${listId}-${n}`}
                role="option"
                aria-selected={n === at}
                className={n === at ? 'is-on' : ''}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(i);
                }}
                onMouseEnter={() => setActive(n)}
              >
                {look ? <StateIcon look={look} size={13} /> : <CircleDashed size={13} className="lk-state-icon is-none" aria-hidden />}
                <b>{i.label}</b>
                {i.canvasId !== links.canvasId && <span className="pk-email">{i.canvasTitle}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** The fields in a menu at screen size, outside the zoomed canvas (a portal): under `anchor` if it fits, else above. */
export function StateMenu({
  anchor,
  title,
  facts,
  onSet,
  menu,
  self,
  item,
}: {
  anchor: DOMRect;
  title: string;
  facts: Facts;
  onSet(patch: TrackPatch): void;
  menu: RefObject<HTMLDivElement | null>;
  self: TrackSelf;
  item?: { nodeId: string };
}) {
  const left = Math.max(8, Math.min(anchor.left, window.innerWidth - 296));
  const [top, setTop] = useState(anchor.bottom + 4);
  const untracked = useRef(!facts.state);
  // No state yet: the menu takes focus, so no state looks chosen
  useLayoutEffect(() => {
    if (untracked.current) menu.current?.focus({ preventScroll: true });
  }, [menu]);
  useLayoutEffect(() => {
    const el = menu.current;
    if (!el) return;
    const place = () => {
      const h = el.offsetHeight;
      const room = window.innerHeight - 8;
      const want = anchor.bottom + 4 + h <= room ? anchor.bottom + 4 : anchor.top - 4 - h >= 8 ? anchor.top - 4 - h : room - h;
      setTop(Math.min(Math.max(8, want), Math.max(8, room - h)));
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [anchor, menu]);
  return createPortal(
    <div ref={menu} className="popover lk-node-menu lk-track-menu" role="dialog" aria-label={title} tabIndex={-1} style={{ top, left }} onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <div className="menu-group">{title}</div>
      <TrackFields facts={facts} onSet={onSet} autoFocus self={self} {...(item ? { item } : {})} />
    </div>,
    document.body,
  );
}

/**
 * A note's or file's tracking in its header: the state chip and owner avatar (`meta`), its repo files' count (`files`,
 * none without a linked repo), a button for untracked nodes (`tool`) and the menu. The S key
 * opens it for the selected node. `head` goes on the header.
 */
export function useNodeTrack(
  id: string,
  node: NodeMap,
  kind: 'note' | 'file',
): { meta: ReactNode; files: ReactNode; tool: ReactNode; menu: ReactNode; head: RefObject<HTMLElement | null>; look?: StateLook; summary: string } {
  const { doc, readOnly } = useCanvas();
  const repo = useRepoContext();
  const changed = useContext(CodeContext).items[`${id}/`]?.changed;
  const [at, setAt] = useState<DOMRect>();
  const menu = useRef<HTMLDivElement>(null);
  const head = usePopover<HTMLElement>(!!at, (open) => !open && setAt(undefined), menu);
  const facts = factsOf(node);
  const look = stateLook(facts, todayIso());
  const votes = useItemVotes(id, '');
  const shared = useSharedProject();
  const what = shared ? 'State, assignee and dates' : 'State and dates';
  const owner = ownerOf(facts.owner);
  const rel = useItemRelations(id, '');
  const blockers = rel?.blockedBy.flatMap((b) => (b.item && b.item.state !== 'done' ? [b.item.label] : [])) ?? [];
  const progress = rel?.children.length ? childProgress(rel.children) : undefined;
  const summary = [trackSummary(facts, owner?.name), rel?.blocked && `blocked by ${blockers.join(', ')}`].filter(Boolean).join(' · ');
  const open = (el: Element) => setAt((now) => (now ? undefined : el.getBoundingClientRect()));

  useEffect(() => {
    if (readOnly) return;
    const onKey = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== id || !head.current) return;
      setAt(head.current.getBoundingClientRect());
    };
    window.addEventListener(TRACK_NODE, onKey);
    return () => window.removeEventListener(TRACK_NODE, onKey);
  }, [id, readOnly, head]);

  const near = facts.due && dueShown(facts) ? facts.due : undefined;
  const chipText = look ? `${lookLabel(look)}${near ? ` · ${formatDue(near)}` : ''}` : near ? `Due ${formatDue(near)}` : '';
  const chip = useBump<HTMLButtonElement & HTMLSpanElement>(chipText);
  const wasDone = useRef<boolean>(undefined);
  useLayoutEffect(() => {
    if (look === 'done' && wasDone.current === false) pop(chip.current);
    wasDone.current = look === 'done';
  }, [look, chip]);
  const Tag = readOnly ? 'span' : 'button';
  const meta = (
    <>
      {chipText && (
        <Detail tip={<TrackCard facts={facts} ownerName={owner?.name} blockers={rel?.blocked ? blockers : undefined} progress={progress} hint={readOnly ? undefined : 'Click or press S to change'} />}>
          <Tag ref={chip} className={`lk-state-chip is-${look ?? 'due'}`} aria-label={`State: ${summary}`} {...(readOnly ? {} : { type: 'button' as const, onClick: (e: MouseEvent) => open(e.currentTarget) })}>
            {look ? <StateIcon look={look} /> : <CircleDashed size={12} aria-hidden />}
            {chipText}
          </Tag>
        </Detail>
      )}
      <PriorityIcon priority={facts.priority} />
      {rel?.blocked && <BlockedChip by={blockers} />}
      {progress && <ProgressChip {...progress} />}
      {votes && (facts.state === 'not-planned' || votes.count > 0) && (
        <VoteButton {...votes} open={facts.state === 'not-planned'} onToggle={votes.toggle} closedAs={look ? lookLabel(look) : undefined} />
      )}
      {owner && shared && (
        <Detail tip={<PersonCard id={owner.id ?? owner.name} name={owner.name} role="Assignee of this item" />}>
          <Tag className="lk-owner-chip" aria-label={`Assignee: ${owner.name}`} {...(readOnly ? {} : { type: 'button' as const, onClick: (e: MouseEvent) => open(e.currentTarget) })}>
            <PersonAvatar id={owner.id ?? owner.name} name={owner.name} size={18} detail={false} />
          </Tag>
        </Detail>
      )}
    </>
  );
  const linked = repo ? (facts.files ?? []) : [];
  const filesText = linked.length
    ? `${linked.length === 1 ? '1 repo file' : `${linked.length} repo files`}: ${linked.join(', ')}${changed?.length ? ` · changed after done: ${changed.join(', ')}` : ''}`
    : '';
  const files = linked.length ? (
    <Tag
      className={`lk-files-chip ${changed?.length ? 'is-changed' : ''}`}
      title={filesText}
      aria-label={filesText}
      {...(readOnly ? {} : { type: 'button' as const, onClick: (e: MouseEvent) => open(e.currentTarget) })}
    >
      {changed?.length ? <TriangleAlert size={12} aria-hidden /> : <FileCode size={12} aria-hidden />}
      {linked.length}
    </Tag>
  ) : null;
  const tool =
    !readOnly && !chipText && !owner ? (
      <button title={`${what} (S)`} aria-label={what} aria-haspopup="dialog" aria-expanded={!!at} onClick={(e) => open(e.currentTarget)}>
        <CircleDashed size={13} />
      </button>
    ) : null;
  const shown = at && (
    <StateMenu
      anchor={at}
      title={kind === 'note' ? 'Track this note' : 'Track this file'}
      facts={facts}
      onSet={(p) => (setNodeTrack(doc, [id], p), markStep('track'), stateSound(p))}
      menu={menu}
      self={{ nodes: [id], key: '' }}
      {...(kind === 'note' ? { item: { nodeId: id } } : {})}
    />
  );
  return { meta, files, tool, menu: shown, head, look, summary };
}

/** The selection bar's button: state, owner and dates for every selected note and file at once (one undo step). */
export function TrackSelection({ ids }: { ids: string[] }) {
  const what = useSharedProject() ? 'State, assignee and dates' : 'State and dates';
  const { doc } = useCanvas();
  const [at, setAt] = useState<DOMRect>();
  const menu = useRef<HTMLDivElement>(null);
  const box = usePopover<HTMLSpanElement>(!!at, (open) => !open && setAt(undefined), menu);
  // What they share shows as set; anything that differs shows as unset
  const all = ids.flatMap((id) => {
    const n = nodesMap(doc).get(id);
    return n ? [factsOf(n)] : [];
  });
  const same = <K extends keyof Facts>(k: K) => (all.every((f) => JSON.stringify(f[k]) === JSON.stringify(all[0]?.[k])) ? all[0]?.[k] : undefined);
  const facts: Facts = Object.fromEntries((['state', 'start', 'due', 'owner', 'priority', 'estimate', 'labels', 'milestones', 'parent', 'blockedBy', 'files'] as const).map((k) => [k, same(k)]).filter(([, v]) => v !== undefined));
  return (
    <span className="popover-wrap" ref={box}>
      <button
        className={`lk-tool icon-only ${at ? 'is-on' : ''}`}
        title={`${what} (S for one)`}
        aria-label={what}
        aria-haspopup="dialog"
        aria-expanded={!!at}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt((now) => (now ? undefined : r));
        }}
      >
        <CircleDot size={16} />
      </button>
      {at && <StateMenu anchor={at} title={ids.length === 1 ? 'Track this note' : `Track ${ids.length} notes`} facts={facts} onSet={(p) => (setNodeTrack(doc, ids, p), markStep('track'), stateSound(p))} menu={menu} self={{ nodes: ids, key: '' }} />}
    </span>
  );
}
