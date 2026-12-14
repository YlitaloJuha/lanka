import { useContext, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { getBezierPath, getViewportForBounds, Position, useReactFlow, useViewportStore, ViewportPortal } from '@xyflow/react';
import { ArrowLeft, ArrowUpRight, Ban, ChevronDown, ChevronRight, GitBranch, MessageSquare, Scan, Waypoints, X } from 'lucide-react';
import { linkKey, ownerOf } from '@lanka/core';
import { useCanvas } from '../editor/canvas-context.ts';
import { MarkdownActionsContext } from '../markdown/actions.ts';
import { useItemLinks, type ItemLinks, type LinkedItem } from '../tasks/useItemLinks.ts';
import { ImpactStep } from '../tasks/ImpactStep.tsx';
import { useCanvasItems } from '../tasks/useFeatures.ts';
import { CodeContext, useNoteCode } from '../tasks/useCode.ts';
import { CodeBadge, DriftNote, StateIcon, stateLook, trackSummary } from '../ui/StateBadge.tsx';
import { Detail, DetailCard } from '../ui/Detail.tsx';
import { canvasPath, navigate } from '../router.ts';
import { showImpact, showNote, showTask, type ImpactSource, type TaskTarget } from '../shell/onboarding.ts';
import { motionMs } from '../motion.ts';
import { Loading } from '../ui/Throbber.tsx';
import { traceGraph } from './impact.ts';
import type { TextFlowNode } from './types.ts';

type Connection = { role: string; item: LinkedItem; blocking?: boolean };
type Blocked = { task: LinkedItem; by: LinkedItem[] };

const selector = (id: string) => `.react-flow__node[data-id="${CSS.escape(id)}"]`;

function shapeOutline(nodeId: string, key: string, colour: string) {
  const colon = key.indexOf(':');
  if (colon < 0) return '';
  const shape = CSS.escape(key.slice(colon + 1));
  return `${selector(nodeId)} .mermaid[data-no="${Number(key.slice(0, colon))}"] :is([data-flow-node="${shape}"], [data-flow-group="${shape}"]) > :is(rect, path, polygon, circle, .label-container) {
    stroke: var(${colour}) !important; stroke-width: 3px !important;
  }`;
}

function wire(from: TextFlowNode, to: TextFlowNode) {
  const centre = (n: TextFlowNode) => {
    const w = (n.measured?.width ?? n.width ?? 0) / 2;
    const h = (n.measured?.height ?? 0) / 2;
    return { x: n.position.x + w, y: n.position.y + h, w, h };
  };
  const a = centre(from);
  const b = centre(to);
  const dx = Math.sign(b.x - a.x);
  const dy = Math.sign(b.y - a.y);
  const across = Math.abs(b.x - a.x) - a.w - b.w >= Math.abs(b.y - a.y) - a.h - b.h;
  return getBezierPath(across ? {
    sourceX: a.x + dx * a.w, sourceY: a.y, sourcePosition: dx > 0 ? Position.Right : Position.Left,
    targetX: b.x - dx * b.w, targetY: b.y, targetPosition: dx > 0 ? Position.Left : Position.Right,
  } : {
    sourceX: a.x, sourceY: a.y + dy * a.h, sourcePosition: dy > 0 ? Position.Bottom : Position.Top,
    targetX: b.x, targetY: b.y - dy * b.h, targetPosition: dy > 0 ? Position.Top : Position.Bottom,
  })[0];
}

/** One marker per note, even when several diagram shapes are waiting on other tasks. */
export function useMapBlockers(links: ItemLinks | undefined) {
  return useMemo(() => {
    const result = new Map<string, Blocked[]>();
    if (!links) return result;
    for (const task of links.items) {
      if (task.canvasId !== links.canvasId || !task.blockedBy?.length) continue;
      const rel = links.relations.get(linkKey(task));
      if (!rel?.blocked) continue;
      const by = rel.blockedBy.flatMap(({ item }) => item && item.state !== 'done' ? [item] : []);
      const list = result.get(task.nodeId) ?? [];
      list.push({ task, by });
      result.set(task.nodeId, list);
    }
    return result;
  }, [links]);
}

export function blockerLayout(width: number, zoom: number, count: number) {
  const extra = count > 1 ? 56 : 0;
  const space = width * zoom - 8 - extra;
  const compact = space < 155 || zoom < 0.35;
  const maxWidth = compact ? 32 : Math.max(108, space - 95);
  return { compact, maxWidth, reserved: count && zoom < 0.75 ? maxWidth + extra + 12 : 0 };
}

export function MapBlockers({ nodes, blocked }: { nodes: TextFlowNode[]; blocked: Map<string, Blocked[]> }) {
  const zoom = useViewportStore((s) => blocked.size && s.transform[2] < 0.75 ? s.transform[2] : 0);
  if (!zoom || !blocked.size) return null;
  return nodes.map((node) => {
    const list = blocked.get(node.id);
    return list && <BlockerPin key={node.id} source={node} nodes={nodes} list={list} zoom={zoom} />;
  });
}

function BlockerPin({ source, nodes, list, zoom }: { source: TextFlowNode; nodes: TextFlowNode[]; list: Blocked[]; zoom: number }) {
  const trace = useContext(MarkdownActionsContext)?.traceTask;
  const [picked, setPicked] = useState<string>();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const index = Math.max(0, list.findIndex(({ task }) => task.key === picked));
  const { task, by } = list[index]!;
  const width = source.measured?.width ?? 0;
  const x = source.position.x + width;
  const y = source.position.y;
  const onScreen = useViewportStore((s) => {
    const [left, top, z] = s.transform;
    return left + x * z > 0 && left + x * z <= s.width && top + y * z >= 0 && top + y * z < s.height;
  });
  if (!onScreen || !trace || !width || source.dragging) return null;
  const { compact, maxWidth } = blockerLayout(width, zoom, list.length);
  const reason = by.map((b) => b.label).join(', ');
  const preview = hovered || focused;
  const local = preview ? by.filter((b) => b.canvasId === task.canvasId) : [];
  const targets = local.length ? nodes.filter((n) => n.id !== source.id && local.some((b) => b.nodeId === n.id)) : [];
  return (
    <>
      {preview && <>
        <style>{`
          ${[source, ...targets].map((n) => `${selector(n.id)} .lk-node`).join(',')} { outline: 2px solid var(--warning); outline-offset: 3px; }
          ${local.map((i) => shapeOutline(i.nodeId, i.key, '--warning')).join('\n')}
          ${shapeOutline(task.nodeId, task.key, '--accent')}
        `}</style>
        <svg className="lk-trace-wires lk-blocker-preview" aria-hidden>
          {targets.map((n) => <path key={n.id} d={wire(source, n)} vectorEffect="non-scaling-stroke" />)}
        </svg>
      </>}
      <div className="lk-blocker-pin nodrag nopan" style={{ transform: `translate(${x}px, ${y}px) scale(${1 / zoom}) translate(calc(-100% - 5px), -40%)` }}
        onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
        <Detail side="top" tip={<DetailCard title={task.label} sub={`Blocked by ${reason}`} />}>
          <button aria-label={`Trace ${task.label}, blocked by ${reason}`} style={{ maxWidth }} onClick={() => trace(task.nodeId, task.key, task.label)}>
            <Ban size={13} aria-hidden />
            {!compact && <>
              {(!task.key || maxWidth >= 195) && <span>Blocked</span>}
              {task.key && <strong>{task.label}</strong>}
              <ArrowUpRight size={13} aria-hidden />
            </>}
          </button>
        </Detail>
        {list.length > 1 && <button aria-label="Next blocked task" title="Next blocked task" onClick={() => setPicked(list[(index + 1) % list.length]!.task.key)}>
          {index + 1}/{list.length}<ChevronRight size={12} aria-hidden />
        </button>}
      </div>
    </>
  );
}

function useTraceView(nodes: TextFlowNode[]) {
  const rf = useReactFlow();
  const width = useViewportStore((s) => s.width);
  const height = useViewportStore((s) => s.height);
  const card = useRef<HTMLElement>(null);
  const fitted = useRef('');
  const fit = (targets: TextFlowNode[], force = true) => {
    if (!card.current || !width || !height || !targets.length) return;
    const top = 72;
    const available = Math.max(100, height - top - card.current.offsetHeight - 36);
    const key = [width, available, ...targets.map((n) => n.id)].join('/');
    if (!force && fitted.current === key) return;
    const bounds = rf.getNodesBounds(targets);
    if (!bounds.height) return;
    if (!force) fitted.current = key;
    const view = getViewportForBounds(bounds, width, available, Number.EPSILON, 1.25, { top: 4, bottom: 4, left: 64, right: 28 });
    void rf.setViewport({ ...view, y: view.y + top }, { duration: motionMs(350) });
  };
  useLayoutEffect(() => { fit(nodes, false); });
  return { card, fit };
}

export function ImpactTrace({ root, id, itemKey, nodes, close }: {
  root: ImpactSource;
  id: string;
  itemKey: string;
  nodes: TextFlowNode[];
  close(): void;
}) {
  const { canvasId } = useCanvas();
  const links = useItemLinks();
  const graph = useMemo(() => links && traceGraph(links, root), [links, root]);
  const steps = graph?.steps ?? [];
  const local = graph?.local ?? [];
  const localCount = steps.filter((s) => s.item.canvasId === canvasId).length;
  const depths = new Map<string, number>();
  for (const { item, depth } of local) if (!depths.has(item.nodeId)) depths.set(item.nodeId, depth);
  const targets = nodes.filter((n) => depths.has(n.id));
  const byId = new Map(targets.map((n) => [n.id, n]));
  const { card, fit } = useTraceView(targets);
  const arrow = useId();
  const [current, setCurrent] = useState(linkKey({ canvasId, nodeId: id, key: itemKey }));
  const atSource = root.canvasId === canvasId;
  const loading = links && !links.project && !links.projectFailed;
  const visit = (target: TaskTarget) => {
    if (target.canvasId === canvasId) {
      const node = byId.get(target.nodeId);
      if (node) {
        setCurrent(linkKey(target));
        fit([node]);
      }
      return;
    }
    showImpact(root, target);
    navigate(canvasPath(target.canvasId));
  };
  return <>
    {!!targets.length && <>
      <style>{`
        .lk-canvas .react-flow__node:not(.react-flow__node-frame):not(:is(${targets.map((n) => selector(n.id)).join(',')})) { opacity: 0.28; }
        ${targets.map((n) => `${selector(n.id)} .lk-node { outline: 2px solid var(${depths.get(n.id) ? '--accent' : '--warning'}); outline-offset: 3px; }`).join('\n')}
        ${local.map(({ item, depth }) => shapeOutline(item.nodeId, item.key, depth ? '--accent' : '--warning')).join('\n')}
      `}</style>
      <ViewportPortal>
        <svg className="lk-trace-wires lk-impact-wires" aria-hidden>
          <defs><marker id={arrow} viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto">
            <polygon points="0,0 10,5 0,10" fill="var(--accent)" stroke="none" />
          </marker></defs>
          {graph?.edges.map(({ from, to, depth }) => {
            const a = byId.get(from), b = byId.get(to);
            return a && b && <path key={from + '/' + to} data-from={from} data-to={to} className={depth > 1 ? 'is-indirect' : undefined}
              d={wire(a, b)} markerEnd={`url(#${arrow})`} vectorEffect="non-scaling-stroke" />;
          })}
        </svg>
        {targets.map((node) => <ImpactLabel key={node.id} node={node} depth={depths.get(node.id)!} />)}
      </ViewportPortal>
    </>}
    <section ref={card} className="lk-trace lk-impact-map" aria-label="Change impact">
      <header>
        {!atSource ? <button className="icon" title="Back to source" aria-label="Back to source" onClick={() => visit(root)}><ArrowLeft size={16} /></button> : <GitBranch size={16} />}
        <strong>{graph?.root?.label ?? root.label}</strong>
        {atSource && root.fromReview && <button className="btn small" onClick={() => {
          close();
          showNote(canvasId, { nodeId: root.nodeId, review: true });
        }}>Back to review</button>}
        <button className="icon" title="Fit affected notes" aria-label="Fit affected notes" onClick={() => { setCurrent(''); fit(targets); }} disabled={!targets.length}><Scan size={15} /></button>
        <button className="icon" title="Close impact (Esc)" aria-label="Close impact" onClick={close}><X size={15} /></button>
      </header>
      <div className="lk-trace-facts" role="status">
        {steps.length ? <>{steps.length} affected {steps.length === 1 ? 'task' : 'tasks'}{localCount < steps.length && ` · ${localCount} on this canvas`}</> :
          !loading && !links?.projectFailed && (graph?.root ? 'No downstream tasks linked to this task.' : 'The source task is no longer available.')}
        {loading && <Loading label="Checking project…" />}
        {links?.projectFailed && <>Project impact unavailable. <button className="btn small" onClick={links.loadProject}>Retry</button></>}
      </div>
      {!!steps.length && <div className="lk-trace-links">
        {steps.map(({ item, depth, via }) => <button key={linkKey(item)} className="lk-impact-row"
          aria-current={linkKey(item) === current || undefined} onClick={() => visit(item)}>
          <ImpactStep depth={depth} />
          {item.state && <StateIcon look={item.state} />}
          <strong>{item.label}{depth > 1 && <small>via {via.label}</small>}</strong>
          {item.canvasId !== canvasId && <small>{item.canvasTitle}</small>}
          {item.canvasId === canvasId ? <Scan size={14} aria-hidden /> : <ArrowUpRight size={14} aria-hidden />}
        </button>)}
      </div>}
    </section>
  </>;
}

function ImpactLabel({ node, depth }: { node: TextFlowNode; depth: number }) {
  const zoom = useViewportStore((s) => s.transform[2]);
  const width = (node.measured?.width ?? 0) * zoom;
  const { x, y } = node.position;
  if (!width || node.dragging) return null;
  const label = depth === 0 ? 'Source' : depth === 1 ? 'Direct' : `${depth} steps`;
  return <span aria-hidden className={'lk-impact-label' + (!depth ? ' is-source' : '')}
    style={{ transform: `translate(${x}px, ${y}px) scale(${1 / zoom}) translate(5px, -85%)` }}>
    {width > 95 ? label : depth || <GitBranch size={13} />}
  </span>;
}

/** Follow explicit task links. A shape's key includes its diagram number. */
export function TaskTrace({ id, itemKey, nodes, trail, trace, close }: {
  id: string;
  itemKey: string;
  nodes: TextFlowNode[];
  trail: TaskTarget[];
  trace(id: string, key: string, label: string, trail: TaskTarget[]): void;
  close(): void;
}) {
  const { doc, canvasId, commentCounts, openComments } = useCanvas();
  const links = useItemLinks();
  const { items } = useCanvasItems(doc);
  const item = items.find((i) => i.nodeId === id && i.key === itemKey);
  const [expanded, setExpanded] = useState(false);
  const graph = useMemo(() => links && item && traceGraph(links, { canvasId, nodeId: id, key: itemKey, label: item.label }), [links, canvasId, id, itemKey, item]);
  const impact = graph?.steps ?? [];
  const root = graph?.root;
  const indirect = impact.filter((i) => i.depth > 1);
  const rel = links?.relations.get(linkKey({ canvasId, nodeId: id, key: itemKey }));
  const connections: Connection[] = [];
  if (rel?.parent?.item) connections.push({ role: 'Parent', item: rel.parent.item });
  for (const { item: dependency } of rel?.blockedBy ?? []) {
    if (!dependency) continue;
    if (dependency.state === 'done') connections.push({ role: 'Resolved', item: dependency });
    else if (item?.state === 'done') connections.push({ role: 'Depends on', item: dependency });
    else connections.push({ role: 'Blocked by', item: dependency, blocking: true });
  }
  for (const child of rel?.children ?? []) connections.push({ role: 'Subtask', item: child });
  for (const { item: target, depth } of impact) {
    if (depth !== 1) continue;
    connections.push({ role: item?.state === 'done' || target.state === 'done' ? 'Required by' : 'Blocks', item: target });
  }
  const here = new Set(connections.filter((c) => c.item.canvasId === canvasId).map((c) => c.item.nodeId));
  const blockers = connections.filter((c) => c.blocking && c.item.canvasId === canvasId).map((c) => c.item);
  const waitingOn = new Set(blockers.map((b) => b.nodeId));
  here.delete(id);
  const source = nodes.find((n) => n.id === id);
  const targets = nodes.filter((n) => here.has(n.id));
  const own = useNoteCode(id);
  const code = useContext(CodeContext).items[`${id}/${itemKey}`] ?? (itemKey ? undefined : own);
  const { card } = useTraceView(source ? [source, ...targets] : []);
  useLayoutEffect(() => {
    if (!item || !source) close();
  }, [source, item, close]);
  if (!item || !source) return null;
  const previous = trail.at(-1);
  const follow = (target: TaskTarget, back = false) => {
    const next = back ? trail.slice(0, -1) : [...trail.slice(-24), { canvasId, nodeId: id, key: itemKey, label: item.label }];
    if (target.canvasId === canvasId) return trace(target.nodeId, target.key, target.label, next);
    showTask(target, next);
    navigate(canvasPath(target.canvasId));
  };
  const count = commentCounts.get(id) ?? 0;
  return (
    <>
      <style>{`
        .lk-canvas .react-flow__node:not(.react-flow__node-frame):not(:is(${[id, ...here].map(selector).join(',')})) { opacity: 0.28; }
        ${targets.map((n) => `${selector(n.id)} .lk-node { outline: 2px solid var(${waitingOn.has(n.id) ? '--warning' : '--accent'}); outline-offset: 3px; }`).join('\n')}
        ${blockers.map((b) => shapeOutline(b.nodeId, b.key, '--warning')).join('\n')}
        ${shapeOutline(id, itemKey, '--accent')}
      `}</style>
      <ViewportPortal>
        <svg className="lk-trace-wires" aria-hidden>
          {targets.map((n) => <path key={n.id} className={waitingOn.has(n.id) ? 'lk-blocker-preview' : undefined} d={wire(source, n)} vectorEffect="non-scaling-stroke" />)}
        </svg>
      </ViewportPortal>
      <section ref={card} className="lk-trace" aria-label="Task connections">
        <header>
          {previous ? <button className="icon" title={`Back to ${previous.label}`} aria-label={`Back to ${previous.label}`} onClick={() => follow(previous, true)}>
            <ArrowLeft size={16} aria-hidden />
          </button> : <Waypoints size={17} aria-hidden />}
          <strong aria-live="polite">{item.label}</strong>
          {!!impact.length && root && <button className="btn small" onClick={() => showImpact(root)}>
            <GitBranch size={13} aria-hidden />Trace impact
          </button>}
          <button className="icon lk-trace-comments" title="Comments on the note" aria-label="Comments on the note" onClick={() => openComments(id)}>
            <MessageSquare size={14} />{count || null}
          </button>
          <button className="icon" title="Close trace (Esc)" aria-label="Close trace" onClick={close}><X size={15} /></button>
        </header>
        <div className="lk-trace-facts">
          {item.state && <StateIcon look={stateLook(item)!} />}
          {trackSummary(item, ownerOf(item.owner)?.name) || 'No state set'}
          {code && <><CodeBadge {...code} /><DriftNote drift={code.drift} changed={code.changed} /></>}
        </div>
        {connections.length > 0 && <div className="lk-trace-links">
          {connections.map(({ role, item: target, blocking }) => (
            <button type="button" key={role + linkKey(target)} className={blocking ? 'is-blocker' : undefined} onClick={() => follow(target)}>
              <span>{role}</span>
              {target.state && <StateIcon look={target.state} />}
              <strong>{target.label}</strong>
              {target.canvasTitle && <small>{target.canvasTitle}</small>}
              <ArrowUpRight size={14} aria-hidden />
            </button>
          ))}
        </div>}
        {links?.projectFailed && <p className="small" role="status">Project impact unavailable. <button className="btn small" onClick={links.loadProject}>Retry</button></p>}
        {indirect.length > 0 && <div className="lk-trace-links">
          <button className="lk-impact" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Indirect impact · {indirect.length}
          </button>
          {expanded && indirect.map(({ item: target, via, depth }) => (
            <button type="button" className="lk-impact-row" key={linkKey(target)} onClick={() => follow(target)}>
              <ImpactStep depth={depth} />
              <strong>{target.label}<small>via {via.label}</small></strong>
              {target.canvasTitle && <small>{target.canvasTitle}</small>}
              <ArrowUpRight size={14} aria-hidden />
            </button>
          ))}
        </div>}
      </section>
    </>
  );
}
