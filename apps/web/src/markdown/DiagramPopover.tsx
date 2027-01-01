import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { MarkdownActionsContext } from './actions.ts';
import { createPortal } from 'react-dom';
import { ARROW_TYPES, ARROW_TYPE_INFO, COLORS, MARKER_COLOURS, childProgress, ownerOf, type ArrowType, type MarkerColour, type ColorName, type DiagramEdge, type DiagramEdit, type DiagramGroup, type DiagramModel, type DiagramNode, type Shape, type TrackPatch } from '@lanka/core';
import { TrackFields, type Facts } from '../tasks/StateMenu.tsx';
import { useSharedProject } from '../shell/context.tsx';
import { VoteButton } from '../tasks/VoteButton.tsx';
import { BlockedChip, CodeBadge, PriorityIcon, ProgressChip, StateIcon, lookLabel, stateLook } from '../ui/StateBadge.tsx';
import { CodeContext } from '../tasks/useCode.ts';
import { useItemLinks, useItemRelations } from '../tasks/useItemLinks.ts';
import { dialogOpen } from '../ui/Modal.tsx';
import { IconRow } from './IconPicker.tsx';
import { showTip } from '../onboarding/Tips.tsx';
import { ArrowDownWideNarrow, Check, Highlighter, Icon, Info, Move, Waypoints } from 'lucide-react';
import { Detail, DetailCard } from '../ui/Detail.tsx';
import { ARROW_ICONS, FLOW_ICON } from './arrowTypes.ts';
import { ShapeCanvas } from './ShapeCanvas.tsx';

/** The flowchart shape or subgraph a popover's state row edits, and its facts now. */
export interface ShapeTrack {
  /** Its Mermaid id. */
  shape: string;
  facts: Facts;
  /** Its label. */
  label?: string;
  /** The highlighter's colour on it. */
  mark?: MarkerColour;
  /** The canvas inside it. */
  canvas?: string;
  /** The note the diagram is in, and the shape's item key (`<diagram>:<id>`). */
  nodeId?: string;
  key?: string;
  /** Its item key (`<diagram>:<id>`), for an issue or a branch from it. */
  itemKey?: string;
  /** Its votes, when it is a proposal (or was one). */
  vote?: { count: number; mine: boolean; voters: string[]; open: boolean; toggle(): void };
}

export type PopoverTarget =
  /** `fresh`: a shape just made. */
  | { kind: 'node'; id: string; anchor: DOMRect; fresh?: boolean }
  | { kind: 'edge'; index: number; anchor: DOMRect }
  /** A click on empty space: `group` is the subgraph clicked inside. */
  | { kind: 'empty'; anchor: DOMRect; group?: string }
  | { kind: 'group'; id: string; anchor: DOMRect }
  /** A connection dropped on empty space: pick the new block. `out`: the subgraph it was dragged out of. */
  | { kind: 'connect'; from: string; anchor: DOMRect; out?: string };

interface Props {
  target: PopoverTarget;
  model: DiagramModel;
  /** A flowchart Lanka draws: Ordered or Freeflow, picked on empty space. */
  layout?: { free: boolean; onPick(mode: 'ordered' | 'free'): void };
  /** A flowchart written out (not the shorthand): subgraphs can be made. */
  canGroup?: boolean;
  /** Spec tracking for this target: a state, owner and dates row. */
  track?: ShapeTrack;
  onEdit(edit: DiagramEdit): void;
  onPickTarget(edge: number): void;
  onClose(): void;
}

const SHAPE_BUTTONS: [Exclude<Shape, 'other'>, string, ReactNode][] = [
  ['box', 'Box', <rect x="2" y="4" width="16" height="12" rx="1" />],
  ['rounded', 'Rounded', <rect x="2" y="4" width="16" height="12" rx="3.5" />],
  ['stadium', 'Stadium (start, end)', <rect x="2" y="5" width="16" height="10" rx="5" />],
  ['circle', 'Circle', <circle cx="10" cy="10" r="7.5" />],
  ['diamond', 'Diamond (decision)', <path d="M10 2 L18 10 L10 18 L2 10 Z" />],
  ['hexagon', 'Hexagon (preparation)', <path d="M6 4 H14 L18 10 L14 16 H6 L2 10 Z" />],
  ['parallelogram', 'Parallelogram (input, output)', <path d="M6 4 H18 L14 16 H2 Z" />],
  ['trapezoid', 'Trapezoid', <path d="M6 4 H14 L18 16 H2 Z" />],
  ['subroutine', 'Subroutine', <path d="M2 4 H18 V16 H2 Z M5 4 V16 M15 4 V16" />],
  ['processes', 'Processes', <path d="M2 6 H15 V17 H2 Z M5 6 V3 H18 V14 H15" />],
  ['document', 'Document', <path d="M3 3 H17 V14 Q13.5 11 10 14 T3 14 Z" />],
  ['documents', 'Documents', <path d="M2 6 H14 V16 Q11 13.5 8 16 T2 16 Z M5 6 V3 H17 V13 H14" />],
  ['database', 'Database', <path d="M3 5 V15 A7 2.5 0 0 0 17 15 V5 A7 2.5 0 0 0 3 5 A7 2.5 0 0 0 17 5" />],
  ['disk', 'Disk (storage)', <path d="M3 5 V15 A7 2.5 0 0 0 17 15 V5 A7 2.5 0 0 0 3 5 A7 2.5 0 0 0 17 5 M3 8 A7 2.5 0 0 0 17 8" />],
  ['cloud', 'Cloud', <path d="M6 15 H15 A3.5 3.5 0 0 0 15.5 8 A5 5 0 0 0 6 7 A4 4 0 0 0 6 15 Z" />],
  ['person', 'Person', <path d="M4 17 A6 5.5 0 0 1 16 17 Z M13 6.5 A3 3 0 1 1 7 6.5 A3 3 0 1 1 13 6.5" />],
];

/** Popover for a clicked flowchart shape, arrow or subgraph. Every action rewrites the diagram text. */
export function DiagramPopover({ target, model, canGroup = false, layout, track, onEdit, onPickTarget, onClose }: Props) {
  const trace = useContext(MarkdownActionsContext)?.traceTask;
  const links = useItemLinks();
  const task = trace && track?.key && links?.items.find((i) => i.canvasId === links.canvasId && i.nodeId === track.nodeId && i.key === track.key);
  const code = useContext(CodeContext);
  const activity = task && code.items[`${task.nodeId}/${task.key}`];
  const box = useRef<HTMLDivElement>(null);
  /** A name typed and not yet saved: leaving with the mouse keeps it, Esc doesn't. */
  const saveName = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    showTip('diagram');
  }, []);

  useEffect(() => {
    // Menus the popover opens (portals of their own) count as inside
    const inside = (t: EventTarget | null) => !!box.current?.contains(t as Node) || (t instanceof Element && !!t.closest('.popover, [role="menu"]'));
    const leave = (t: EventTarget | null) => {
      if (inside(t)) return;
      saveName.current?.();
      onClose();
    };
    const down = (e: MouseEvent) => leave(e.target);
    // A wheel outside pans or zooms the canvas away from the shape; inside, it scrolls the popover
    const wheel = (e: WheelEvent) => leave(e.target);
    // Esc closes it wherever focus is, before the canvas sees the key
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || dialogOpen() || document.querySelector('.pk-float') || (e.target as Element | null)?.closest?.('[data-esc-own]')) return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('mousedown', down, true);
    // Capture: React Flow stops the wheel events it pans with
    window.addEventListener('wheel', wheel, { passive: true, capture: true });
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('mousedown', down, true);
      window.removeEventListener('wheel', wheel, true);
      window.removeEventListener('keydown', esc, true);
    };
  }, [onClose]);

  /** `keepOpen`: for edits made several in a row (the state row). */
  const act = (edit: DiagramEdit, keepOpen = false) => {
    onEdit(edit);
    if (!keepOpen) onClose();
  };

  const { anchor } = target;
  const centredAt = (w: number) => Math.min(Math.max(8, anchor.left + anchor.width / 2 - w / 2), window.innerWidth - w - 8);
  const centred = centredAt(304);
  // Below the anchor if it fits, else above, else beside it (so the shape stays in view): measured once rendered
  const [{ left, top }, setPlace] = useState({ left: centred, top: anchor.bottom + 8 });
  // Placed again whenever its content grows or shrinks (the state section opening), so it never runs off screen
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const place = () => {
      const h = el.offsetHeight;
      const w = el.offsetWidth || 304;
      const centred = centredAt(w);
      const room = window.innerHeight - 8;
      let next: { left: number; top: number };
      if (anchor.bottom + 8 + h <= room) next = { left: centred, top: anchor.bottom + 8 };
      else if (anchor.top - 8 - h >= 8) next = { left: centred, top: anchor.top - 8 - h };
      else {
        const side = anchor.right + 8 + w <= window.innerWidth - 8 ? anchor.right + 8 : anchor.left - 8 - w >= 8 ? anchor.left - 8 - w : centred;
        next = { left: side, top: Math.min(Math.max(8, anchor.top + anchor.height / 2 - h / 2), Math.max(8, room - h)) };
      }
      next.top = Math.min(Math.max(8, next.top), Math.max(8, room - h));
      setPlace((was) => (was.left === next.left && was.top === next.top ? was : next));
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [anchor, target.kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const shownNode = target.kind === 'node' ? model.nodes.find((n) => n.id === target.id) : undefined;
  return createPortal(
    <div
      ref={box}
      className="dg-pop"
      style={{ left, top }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') onClose();
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {track?.key && trace && (
        <div className="dg-row dg-trace">
          <button className="btn small ghost" disabled={!task} title={task ? undefined : 'Set a state or assignee to trace this task'} onClick={() => {
            if (!task) return;
            saveName.current?.();
            onClose();
            trace(task.nodeId, task.key, task.label);
          }}>
            <Waypoints size={14} aria-hidden /> Trace task
          </button>
          {activity && <CodeBadge {...activity} />}
        </div>
      )}
      {target.kind === 'node' && shownNode && <NodePanel node={shownNode} model={model} canGroup={canGroup} {...(target.fresh ? { fresh: true } : {})} saveName={saveName} act={act} />}
      {target.kind === 'edge' && model.edges[target.index] && <EdgePanel edge={model.edges[target.index]!} model={model} act={act} onPick={() => onPickTarget(target.index)} />}
      {target.kind === 'edge' && model.edges[target.index] && <MarkerRow mark={model.edges[target.index]!.mark} onSet={(mark) => act({ op: 'arrowLine', edge: target.index, set: { mark } }, true)} />}
      {target.kind === 'group' && model.groups?.some((g) => g.id === target.id) && <GroupPanel group={model.groups.find((g) => g.id === target.id)!} model={model} act={act} />}
      {track && <ShapeCanvas {...(track.canvas ? { canvas: track.canvas } : {})} {...(track.label ? { label: wordsOf(track.label) } : {})} onSet={(canvas) => act({ op: 'track', shape: track.shape, set: { canvas } }, true)} />}
      {track && <MarkerRow mark={track.mark} onSet={(mark) => act({ op: 'track', shape: track.shape, set: { mark } }, true)} />}
      {track && <TrackRow track={track} onSet={(set) => act({ op: 'track', shape: track.shape, set }, true)} />}
      {target.kind === 'connect' && target.out && model.groups?.some((g) => g.id === target.out) && (
        <button className="dg-btn" autoFocus onClick={() => act({ op: 'moveToGroup', id: target.from })}>
          Move out of {plain(model.groups.find((g) => g.id === target.out)!.label)}
        </button>
      )}
      {target.kind === 'connect' &&
        (canGroup ? (
          <>
            <p className="dg-title">New shape from {plain(model.nodes.find((n) => n.id === target.from)?.label ?? target.from)}</p>
            <ShapeGrid onPick={(shape) => act({ op: 'add', from: target.from, shape })} />
          </>
        ) : (
          <button className="dg-btn" autoFocus onClick={() => act({ op: 'add', from: target.from })}>
            + New shape
          </button>
        ))}
      {target.kind === 'empty' && (
        <div className="dg-row">
          <button className="dg-btn" autoFocus onClick={() => act({ op: 'addNode', group: target.group })}>
            + New shape
          </button>
          {canGroup && (
            <button className="dg-btn" onClick={() => act({ op: 'addGroup', parent: target.group })}>
              + New subgraph
            </button>
          )}
        </div>
      )}
      {target.kind === 'empty' && layout && <LayoutRow {...layout} />}
    </div>,
    document.body,
  );
}

/** Ordered or Freeflow, and what each means. */
function LayoutRow({ free, onPick }: { free: boolean; onPick(mode: 'ordered' | 'free'): void }) {
  const tip = (
    <DetailCard icon={<Info size={14} />} title="Diagram layout">
      <p>
        <strong>Ordered</strong> lays the shapes out for you, in layers along the arrows and the diagram's direction. Every change lays it out again.
      </p>
      <p>
        <strong>Freeflow</strong> keeps the shapes where you drag them (drag from a shape's nudging arrows to connect). A new shape lands where you click or drop its arrow. The places are kept with the note, for everyone, not in its text.
      </p>
    </DetailCard>
  );
  return (
    <div className="dg-layout">
      <span className="dg-layout-name">Layout</span>
      <div className="dg-row" role="radiogroup" aria-label="Diagram layout">
        <button type="button" role="radio" aria-checked={!free} className={`dg-btn ${!free ? 'is-on' : ''}`} onClick={() => onPick('ordered')}>
          <ArrowDownWideNarrow size={13} aria-hidden /> Ordered
        </button>
        <button type="button" role="radio" aria-checked={free} className={`dg-btn ${free ? 'is-on' : ''}`} onClick={() => onPick('free')}>
          <Move size={13} aria-hidden /> Freeflow
        </button>
      </div>
      <Detail tip={tip} tabbable label="About diagram layouts" className="dg-layout-info">
        <Info size={14} aria-hidden />
      </Detail>
    </div>
  );
}

function NodePanel({ node, model, canGroup, fresh, saveName, act }: { node: DiagramNode; model: DiagramModel; canGroup: boolean; fresh?: boolean; saveName: RefObject<(() => void) | undefined>; act(e: DiagramEdit, keepOpen?: boolean): void }) {
  const [lines, setLines] = useState(node.label.replace(/<br\s*\/?>/gi, '\n'));
  const horizontal = model.direction === 'LR' || model.direction === 'RL';
  const typed = lines
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('<br/>');
  const save = () => {
    if (typed && typed !== node.label) act({ op: 'rename', id: node.id, label: typed }, true);
  };
  useEffect(() => {
    saveName.current = save;
    return () => {
      saveName.current = undefined;
    };
  });
  return (
    <>
      <textarea
        className="dg-input dg-label"
        autoFocus
        rows={Math.min(4, lines.split('\n').length)}
        value={lines}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setLines(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey) return;
          e.preventDefault();
          // A shape just made stays open: its name, then its owner and dates, in one go
          if (typed) act({ op: 'rename', id: node.id, label: typed }, fresh);
        }}
        aria-label="Shape label (Shift+Enter for a new line)"
        title="Enter saves · Shift+Enter adds a line"
      />
      <ShapeGrid current={node.icon || node.image ? undefined : node.shape} onPick={(shape) => act({ op: 'shape', id: node.id, shape })} />
      <IconRow node={node} act={act} />
      {canGroup && <Swatches current={node.color} onPick={(color) => act({ op: 'color', id: node.id, color })} />}
      {canGroup && (
        <label className="dg-field">
          Move to
          <select
            value={node.group ?? ''}
            onChange={(e) =>
              act(e.target.value === NEW_GROUP ? { op: 'addGroup', ids: [node.id], parent: node.group } : { op: 'moveToGroup', id: node.id, group: e.target.value || undefined })
            }
          >
            <option value="">Top level</option>
            {model.groups?.map((g) => (
              <option key={g.id} value={g.id}>
                {plain(g.label)}
              </option>
            ))}
            <option value={NEW_GROUP}>New subgraph…</option>
          </select>
        </label>
      )}
      <div className="dg-row">
        <button className="dg-btn" onClick={() => act({ op: 'add', from: node.id })}>
          + Connected shape
        </button>
        <button className="dg-btn" title="Flip the diagram direction" onClick={() => act({ op: 'flip' })}>
          {horizontal ? '↕ Top-down' : '↔ Left-right'}
        </button>
      </div>
      <button className="dg-btn danger" onClick={() => act({ op: 'deleteNode', id: node.id })}>
        Delete shape
      </button>
      <p className="dg-tip">Drag from a shape to another to connect them, out and back onto itself for a loop, or to empty space for a new shape.</p>
    </>
  );
}

function ShapeGrid({ current, onPick }: { current?: Shape; onPick(shape: Exclude<Shape, 'other'>): void }) {
  return (
    <div className="dg-shapes">
      {SHAPE_BUTTONS.map(([shape, name, icon]) => (
        <button key={shape} className={`dg-btn icon ${current === shape ? 'is-on' : ''}`} title={name} onClick={() => onPick(shape)}>
          <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5">
            {icon}
          </svg>
        </button>
      ))}
    </div>
  );
}

type Ends = 'arrow' | 'both' | 'none';
const ENDS: [Ends, string, string][] = [
  ['arrow', '→', 'Arrowhead'],
  ['both', '↔', 'Arrowheads at both ends'],
  ['none', '—', 'No arrowhead'],
];

/** What an arrow means: the plain flow line, then the types; the chosen one's meaning below. */
function ArrowTypeRow({ current, onPick }: { current: ArrowType | undefined; onPick(type: ArrowType | null): void }) {
  const info = current ? ARROW_TYPE_INFO[current] : undefined;
  return (
    <div className="dg-arrow-types">
      <div className="dg-arrow-grid" role="group" aria-label="Arrow type">
        <button type="button" className={`dg-btn icon ${current ? '' : 'is-on'}`} aria-pressed={!current} aria-label="Flow" title="Flow: the next step" onClick={() => onPick(null)}>
          <Icon iconNode={FLOW_ICON.node} size={15} aria-hidden="true" />
        </button>
        {ARROW_TYPES.map((t) => (
          <button key={t} type="button" className={`dg-btn icon is-type-${t} ${current === t ? 'is-on' : ''}`} aria-pressed={current === t} aria-label={ARROW_TYPE_INFO[t].name} title={`${ARROW_TYPE_INFO[t].name}: ${ARROW_TYPE_INFO[t].means}`} onClick={() => onPick(current === t ? null : t)}>
            <Icon iconNode={ARROW_ICONS[t].node} size={15} aria-hidden="true" />
          </button>
        ))}
      </div>
      <p className="dg-hint">
        <strong>{info?.name ?? 'Flow'}</strong> · {info?.means ?? 'The next step'}
      </p>
    </div>
  );
}

/** No colour, then the palette; the swatch shows the tone it writes (0: light fill, 1: strong). */
export function Swatches({ current, tone = 0, onPick }: { current?: ColorName | 'custom'; tone?: 0 | 1; onPick(color?: ColorName): void }) {
  return (
    <div className="dg-swatches">
      <button className={`dg-swatch is-none ${!current ? 'is-on' : ''}`} title={current === 'custom' ? 'Clear its own style' : 'No colour'} onClick={() => onPick(undefined)}>
        ×
      </button>
      {(Object.keys(COLORS) as ColorName[]).map((c) => (
        <button
          key={c}
          className={`dg-swatch ${current === c ? 'is-on' : ''}`}
          title={c[0]!.toUpperCase() + c.slice(1)}
          style={{ background: COLORS[c][tone], borderColor: COLORS[c][1] }}
          onClick={() => onPick(c)}
        />
      ))}
    </div>
  );
}

/** A label as one line of text: `<br/>` becomes a space. */
const plain = (label: string) => label.replace(/<br\s*\/?>/gi, ' ');
/** Derive a plain-text canvas title. Keep unmatched brackets as written. */
function labelText(label: string) {
  const parts: string[] = [];
  let at = 0;
  while (at < label.length) {
    const start = label.indexOf('<', at);
    if (start < 0) break;
    const end = label.indexOf('>', start + 1);
    if (end < 0) break;
    parts.push(label.slice(at, start));
    at = end + 1;
  }
  return parts.join('') + label.slice(at);
}

const wordsOf = (label: string) =>
  labelText(plain(label))
    .replace(/^`|`$/g, '')
    .replace(/[#&]quot;/g, '"')
    .replace(/[#&]lt;/g, '<')
    .replace(/[#&]gt;/g, '>')
    .replace(/[#&]amp;/g, '&');

/** "Move to" choice that wraps the shape in a new subgraph. */
const NEW_GROUP = ' new';

const DIRECTIONS: [DiagramGroup['direction'], string, string][] = [
  [undefined, 'Auto', 'Follow the diagram'],
  ['LR', '↔ Across', 'Lay out its shapes left to right'],
  ['TB', '↕ Down', 'Lay out its shapes top to bottom'],
];

/** A clicked subgraph: title, direction inside, order among its neighbours, new shape, delete. */
function GroupPanel({ group, model, act }: { group: DiagramGroup; model: DiagramModel; act(e: DiagramEdit): void }) {
  const [label, setLabel] = useState(group.label);
  const level = model.groups!.filter((g) => g.parent === group.parent);
  const k = level.findIndex((g) => g.id === group.id);
  const dir = group.direction === 'TD' ? 'TB' : group.direction;
  return (
    <>
      <input
        className="dg-input"
        autoFocus
        value={label}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setLabel(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && act({ op: 'renameGroup', id: group.id, label: label.trim() })}
        aria-label="Subgraph title"
      />
      <div className="dg-row">
        {DIRECTIONS.map(([d, name, tip]) => (
          <button key={name} className={`dg-btn ${dir === d ? 'is-on' : ''}`} title={tip} onClick={() => act({ op: 'groupDirection', id: group.id, direction: d })}>
            {name}
          </button>
        ))}
      </div>
      <Swatches current={group.color} onPick={(color) => act({ op: 'color', id: group.id, color })} />
      <div className="dg-row">
        <button className="dg-btn" disabled={k <= 0} onClick={() => act({ op: 'moveGroup', id: group.id, by: -1 })}>
          ← Earlier
        </button>
        <button className="dg-btn" disabled={k >= level.length - 1} onClick={() => act({ op: 'moveGroup', id: group.id, by: 1 })}>
          Later →
        </button>
      </div>
      <div className="dg-row">
        <button className="dg-btn" title="A new shape inside it" onClick={() => act({ op: 'addNode', group: group.id })}>
          + Shape
        </button>
        <button className="dg-btn" title="A new subgraph inside it" onClick={() => act({ op: 'addGroup', parent: group.id })}>
          + Subgraph
        </button>
      </div>
      <div className="dg-row">
        <button className="dg-btn" title="Remove the box; its shapes stay" onClick={() => act({ op: 'deleteGroup', id: group.id, keep: true })}>
          Remove box
        </button>
        <button className="dg-btn danger" onClick={() => act({ op: 'deleteGroup', id: group.id, keep: false })}>
          Delete all
        </button>
      </div>
      <p className="dg-tip">Lanka places subgraphs along the arrows; their order in the text nudges it. A direction inside is ignored when its shapes connect outside. Drag a shape onto a subgraph to move it in.</p>
    </>
  );
}

function EdgePanel({ edge, model, act, onPick }: { edge: DiagramEdge; model: DiagramModel; act(e: DiagramEdit, keepOpen?: boolean): void; onPick(): void }) {
  const [label, setLabel] = useState(edge.label ?? '');
  const options = () => (
    <>
      {model.nodes.map((n) => (
        <option key={n.id} value={n.id}>
          {plain(n.label)}
        </option>
      ))}
      {!!model.groups?.length && (
        <optgroup label="Subgraphs">
          {model.groups.map((g) => (
            <option key={g.id} value={g.id}>
              {plain(g.label)}
            </option>
          ))}
        </optgroup>
      )}
    </>
  );
  return (
    <>
      <label className="dg-field">
        From
        <select value={edge.from} onChange={(e) => act({ op: 'reconnect', edge: edge.index, from: e.target.value })}>
          {options()}
        </select>
      </label>
      <label className="dg-field">
        To
        <select value={edge.to} onChange={(e) => act({ op: 'reconnect', edge: edge.index, to: e.target.value })}>
          {options()}
        </select>
      </label>
      <button className="dg-btn" onClick={onPick}>
        Click a new target shape…
      </button>
      <ArrowTypeRow current={edge.type} onPick={(type) => act({ op: 'arrowLine', edge: edge.index, set: { type } }, true)} />
      {edge.style && (
        <div className="dg-row" role="group" aria-label="Ends">
          {ENDS.map(([ends, glyph, name]) => {
            const on = ends === (edge.style!.head === 'none' ? 'none' : edge.style!.both ? 'both' : 'arrow');
            return (
              <button key={ends} type="button" className={`dg-btn icon ${on ? 'is-on' : ''}`} aria-pressed={on} aria-label={name} title={name} onClick={() => act({ op: 'edgeStyle', edge: edge.index, head: ends === 'none' ? 'none' : 'arrow', both: ends === 'both' })}>
                {glyph}
              </button>
            );
          })}
        </div>
      )}
      <input
        className="dg-input"
        placeholder={edge.type ? ARROW_TYPE_INFO[edge.type].hint : 'Arrow label'}
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && act({ op: 'edgeLabel', edge: edge.index, label })}
        aria-label="Arrow label"
      />
      <div className="dg-row">
        <button className="dg-btn" onClick={() => act({ op: 'reverse', edge: edge.index })}>
          ⇄ Reverse
        </button>
        <button className="dg-btn danger" onClick={() => act({ op: 'deleteEdge', edge: edge.index })}>
          Delete arrow
        </button>
      </div>
    </>
  );
}

/** The highlighter: a colour on the shape or arrow; the chosen one again takes it off. */
function MarkerRow({ mark, onSet }: { mark: MarkerColour | undefined; onSet(mark: MarkerColour | null): void }) {
  return (
    <div className="dg-row dg-markers" role="group" aria-label="Highlight">
      <span className="dg-markers-label">
        <Highlighter size={13} aria-hidden="true" /> Highlight
      </span>
      {MARKER_COLOURS.map((c) => (
        <button key={c} type="button" className={`dg-marker is-${c}`} aria-pressed={mark === c} aria-label={c[0]!.toUpperCase() + c.slice(1)} title={c[0]!.toUpperCase() + c.slice(1)} onClick={() => onSet(mark === c ? null : c)}>
          {mark === c && <Check size={12} aria-hidden="true" />}
        </button>
      ))}
    </div>
  );
}

/** State, assignee and dates of a shape, folded until opened. */
function TrackRow({ track, onSet }: { track: ShapeTrack; onSet(set: TrackPatch): void }) {
  const look = stateLook(track.facts);
  const shared = useSharedProject();
  const owner = shared ? ownerOf(track.facts.owner)?.name : undefined;
  const rel = useItemRelations(track.nodeId ?? '', track.key);
  // Opens with the facts, and stays as the person left it: a fact cleared under the pointer mustn't fold it away
  const set = !!look || !!owner || !!track.facts.priority;
  const [open, setOpen] = useState(set);
  useEffect(() => {
    if (set) setOpen(true);
  }, [set]);
  return (
    <details className="dg-track" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        {look ? <StateIcon look={look} size={13} /> : null}
        {look ? lookLabel(look) : shared ? 'State, assignee, dates' : 'State, dates'}
        {owner ? ` · ${owner}` : ''}
        <PriorityIcon priority={track.facts.priority} />
        {track.key && rel?.blocked && <BlockedChip by={rel.blockedBy.flatMap((b) => (b.item && b.item.state !== 'done' ? [b.item.label] : []))} />}
        {track.key && !!rel?.children.length && <ProgressChip {...childProgress(rel.children)} />}
      </summary>
      {track.vote && (track.vote.open || track.vote.count > 0) && (
        <div className="dg-row dg-vote">
          <VoteButton {...track.vote} onToggle={track.vote.toggle} />
          <span className="muted small">{track.vote.open ? 'Vote for this proposal' : 'Voting closed'}</span>
        </div>
      )}
      <TrackFields
        facts={track.facts}
        onSet={onSet}
        {...(track.nodeId && track.key ? { self: { nodes: [track.nodeId], key: track.key } } : {})}
        {...(track.nodeId && track.itemKey ? { item: { nodeId: track.nodeId, shape: track.itemKey } } : {})}
      />
    </details>
  );
}
