// The canvas spotlight: one note (and a diagram shape in it) stays bright while the rest fades, after Tasks or a
// comment's Show takes you there. Esc, a click on empty canvas, or × on its chip (top of the canvas) ends it.

import { useContext, useEffect, useSyncExternalStore } from 'react';
import { Waypoints, X } from 'lucide-react';
import { MarkdownActionsContext } from '../markdown/actions.ts';
import { useItemLinks } from '../tasks/useItemLinks.ts';
import { ImpactTrace, TaskTrace } from './TaskTrace.tsx';
import type { ImpactSource, TaskTarget } from '../shell/onboarding.ts';
import type { TextFlowNode } from './types.ts';

export interface Spot {
  nodeId: string;
  /** A diagram shape's id inside the note. */
  shape?: string;
  key?: string;
  trace?: TaskTarget[];
  impact?: ImpactSource;
  label: string;
}

let spot: Spot | undefined;
const subs = new Set<() => void>();

export function setSpotlight(next: Spot | undefined) {
  if (spot === next || (!spot && !next)) return;
  spot = next;
  subs.forEach((cb) => cb());
}

export const useSpotlight = () =>
  useSyncExternalStore(
    (cb) => (subs.add(cb), () => void subs.delete(cb)),
    () => spot,
  );

const quoted = (s: string) => `"${s.replace(/["\\]/g, '\\$&')}"`;

/** The fade, the outline and the chip. Rendered once by the canvas, inside it. */
export function Spotlight({ nodes, close }: { nodes: TextFlowNode[]; close(): void }) {
  const s = useSpotlight();
  const trace = useContext(MarkdownActionsContext)?.traceTask;
  const links = useItemLinks();
  const tracing = !!s?.trace;
  const loadProject = links?.loadProject;
  useEffect(() => {
    if (!tracing || !loadProject) return;
    loadProject();
    const timer = setInterval(() => !document.hidden && loadProject(), 60_000);
    window.addEventListener('focus', loadProject);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', loadProject);
    };
  }, [tracing, loadProject]);
  // Leaving the canvas ends it
  useEffect(() => () => setSpotlight(undefined), []);
  if (!s) return null;
  if (s.impact) return <ImpactTrace root={s.impact} id={s.nodeId} itemKey={s.key ?? ''} nodes={nodes} close={close} />;
  if (s.trace && s.key !== undefined && trace) return <TaskTrace key={s.nodeId + '/' + s.key} id={s.nodeId} itemKey={s.key} nodes={nodes} trail={s.trace} trace={trace} close={close} />;
  const node = `.lk-canvas .react-flow__node[data-id=${quoted(s.nodeId)}]`;
  const task = s.key !== undefined && links?.items.find((i) => i.canvasId === links.canvasId && i.nodeId === s.nodeId && i.key === s.key);
  const diagram = s.key ? `${node} .mermaid[data-no="${Number(s.key.split(':')[0])}"]` : node;
  const shape =
    s.shape &&
    [
      `${diagram} :is([data-flow-node=${quoted(s.shape)}], [data-flow-group=${quoted(s.shape)}]) > :is(.label-container, rect, polygon, circle, path)`,
      ...['state', 'classId'].map((k) => `${diagram} :is(g.node, g.icon-shape, g.image-shape)[id*=${quoted(`-${k}-${s.shape}-`)}] :is(.label-container, .basic, rect, polygon, circle, path):not(svg svg *)`),
      // A Gantt bar or milestone: its rect's id ends with the task's id
      `${node} rect[id$=${quoted(`-${s.shape}`)}]`,
      // A Kanban card or a timeline event (Mermaid.tsx marks them)
      `${node} [data-lk-shape=${quoted(s.shape)}] :is(rect.basic, path.node-bkg)`,
      // A requirement or element box (Mermaid.tsx marks them)
      `${node} g.node[data-lk-shape=${quoted(s.shape)}] > .label-container > path`,
    ].join(',\n');
  return (
    <>
      <style>{`
.lk-canvas .react-flow__node:not(.react-flow__node-frame):not([data-id=${quoted(s.nodeId)}]) { opacity: 0.3; transition: opacity var(--motion); }
${node} .lk-node { outline: 2px solid var(--accent); outline-offset: 3px; }
${shape ? `${shape} { stroke: var(--accent) !important; stroke-width: 3px !important; }` : ''}
`}</style>
      <div className="lk-spot-chip" role="status">
        <span>Showing: {s.label}</span>
        {task && trace && <button className="btn small ghost" onClick={() => trace(task.nodeId, task.key, task.label)}><Waypoints size={14} aria-hidden /> Trace</button>}
        <button className="icon" title="Show everything (Esc)" aria-label="Stop showing" onClick={close}>
          <X size={12} />
        </button>
      </div>
    </>
  );
}
