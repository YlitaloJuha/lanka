import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { diagramModel, drawnDiagram, freeLayout, placesOf, trackFactsOf, trackLinesOf, type DiagramBlock, type DiagramEdit, type FlowPlaces } from '@lanka/core';
import { useItemLinks } from '../tasks/useItemLinks.ts';
import { DiagramPopover, type PopoverTarget, type ShapeTrack } from './DiagramPopover.tsx';
import { SHAPE_G, paintArrowTypes, paintFiles, paintLens, paintMarks, paintNew, paintTracking, type LensFocus } from './trackBadges.ts';
import { useRepoContext } from '../ui/RepoChip.tsx';
import { enterLens } from './lens.ts';
import { useOutlines } from './outlines.ts';
import { CanvasContext } from '../editor/canvas-context.ts';
import { NewShapesContext } from './useChanges.ts';
import { VotesContext } from '../tasks/useVotes.ts';
import { useDark } from '../shell/theme.ts';
import { LatestRunner, PictureCache, firstPicture, pictureKey, pictures, placeKey, places, type Picture } from '../shell/diagramPictures.ts';
import { useDiagramLayout, type DiagramLayout } from '../shell/diagramLayout.ts';
import { withCanvasPictures } from './icons.ts';
import { renderSequence } from './sequenceSvg.ts';
import { paintFrames } from './pictureFrames.ts';
import { MarkdownActionsContext } from './actions.ts';
import { Loading } from '../ui/Throbber.tsx';
import { flowMeasure, ownFlowchart, patchFlow, renderFlow, type FlowPicture } from './flowSvg.ts';
import { useFlowPlaces } from './flowPlaces.ts';
import { EASE_OUT, motionMs } from '../motion.ts';
import { askConfirm } from '../ui/confirm.tsx';

let renderSeq = 0;
/** Per page load, so ids stay unique after a hot reload resets the counter. */
const RUN = Math.random().toString(36).slice(2, 7);

/** A new picture dissolves in under the old one this long. */
const FADE_MS = 140;
/** How long a text that doesn't render may wait for a fix before the last good picture shows the error. */
const ERROR_DELAY = 800;

/** A re-laid flowchart's shapes glide to their new places this long (nothing under reduced motion: it fades). */
const GLIDE_MS = 240;

/** What Lanka drew for each of its flowchart pictures, by the picture's id. */
const flows = new PictureCache<FlowPicture>(400);
const flowOf = (svg: Element | null | undefined) => (svg?.id ? flows.get(svg.id) : undefined);

/** Draws a fence Lanka draws: a sequence diagram, or a flowchart (Ordered in layers, or Freeflow at its places). A text
 *  it can't read throws, saying which line. */
async function renderSvg(code: string, layout: DiagramLayout, here?: string, free = ''): Promise<string> {
  const id = `lk-mermaid-${RUN}${++renderSeq}`;
  if (drawnDiagram(code) === 'sequence') return renderSequence(code, id);
  const pic = await renderFlow(code, { id, curves: layout === 'dagre', ...(here ? { here } : {}), ...(free ? { places: JSON.parse(free) as FlowPlaces } : {}) });
  flows.set(id, pic);
  return pic.svg;
}

/** Where `svg` sits inside `frame`, in the frame's own pixels (without canvas zoom). */
function placeOf(frame: HTMLElement, svg: Element) {
  const r = svg.getBoundingClientRect();
  const b = frame.getBoundingClientRect();
  const k = frame.offsetWidth ? b.width / frame.offsetWidth : 1;
  return { left: (r.left - b.left) / k, top: (r.top - b.top) / k, width: r.width / k, height: r.height / k };
}

/** The old picture, badges and all, lies over the new one and fades out: a re-render dissolves instead of jumping. It
 *  sits beside the diagram's box, so clicks and drags only ever find the new picture. */
function fadeOut(frame: HTMLElement, old: SVGSVGElement, at: ReturnType<typeof placeOf>, ms: number) {
  old.classList.add('mermaid-leaving');
  old.setAttribute('aria-hidden', 'true');
  // Out of the diagram's box the styles that hide them don't reach: they would flash as dots and bars
  old.querySelectorAll('.lk-node-handle, .lk-edge-hit').forEach((el) => el.remove());
  Object.assign(old.style, { left: `${at.left}px`, top: `${at.top}px`, width: `${at.width}px`, height: `${at.height}px` });
  frame.append(old);
  old.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: 'ease-out', fill: 'forwards' });
  setTimeout(() => old.remove(), ms + 50);
}

/** Where each shape of a Lanka flowchart is on screen (its outline's centre), and each subgraph's corner. */
function screenPlaces(svg: SVGSVGElement) {
  const out = new Map<string, { x: number; y: number }>();
  for (const g of svg.querySelectorAll<SVGGElement>('g[data-flow-node]')) {
    const r = (g.querySelector(':scope > .label-container') ?? g).getBoundingClientRect();
    out.set(`n:${g.dataset.flowNode}`, { x: r.left + r.width / 2, y: r.top + r.height / 2 });
  }
  for (const g of svg.querySelectorAll<SVGGElement>('g[data-flow-group]')) {
    const r = (g.querySelector(':scope > rect') ?? g).getBoundingClientRect();
    out.set(`g:${g.dataset.flowGroup}`, { x: r.left, y: r.top });
  }
  return out;
}

/** A re-laid flowchart: shapes and subgraphs glide from where they were, new ones and the arrows fade in. */
function glide(svg: SVGSVGElement, from: Map<string, { x: number; y: number }>, ms: number) {
  const k = svg.getBoundingClientRect().width / (svg.viewBox.baseVal.width || 1) || 1;
  const opts = { duration: ms, easing: EASE_OUT };
  const move = (el: SVGGElement, key: string, now: { x: number; y: number }) => {
    const was = from.get(key);
    if (!was) return el.animate?.([{ opacity: 0 }, { opacity: 1 }], opts);
    const [dx, dy] = [(was.x - now.x) / k, (was.y - now.y) / k];
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    const at = /translate\(\s*([-\d.e]+)[ ,]+([-\d.e]+)\s*\)/.exec(el.getAttribute('transform') ?? '');
    const [x, y] = at ? [Number(at[1]), Number(at[2])] : [0, 0];
    el.animate?.([{ transform: `translate(${x + dx}px, ${y + dy}px)` }, { transform: `translate(${x}px, ${y}px)` }], opts);
  };
  const now = screenPlaces(svg);
  for (const g of svg.querySelectorAll<SVGGElement>('g[data-flow-node]')) move(g, `n:${g.dataset.flowNode}`, now.get(`n:${g.dataset.flowNode}`)!);
  for (const g of svg.querySelectorAll<SVGGElement>('g[data-flow-group]')) move(g, `g:${g.dataset.flowGroup}`, now.get(`g:${g.dataset.flowGroup}`)!);
  for (const g of svg.querySelectorAll(':scope > g.edgePaths, :scope > g.edgeLabels')) g.animate?.([{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], opts);
}

/** Same text, theme, layout and places. */
const same = (a: { code: string; dark: boolean; layout: DiagramLayout; free?: string }, b: { code: string; dark: boolean; layout: DiagramLayout; free?: string }) =>
  a.code === b.code && a.dark === b.dark && a.layout === b.layout && (a.free ?? '') === (b.free ?? '');

interface Job {
  code: string;
  dark: boolean;
  layout: DiagramLayout;
  free: string;
  place?: { nodeId: string; no: number };
}

export interface EditableDiagram {
  block: DiagramBlock;
  apply(edit: DiagramEdit): void;
}

/** How close (screen px) a drop must be to a shape to connect to it. */
const SNAP = 24;

/** The line drawn while dragging from one shape to another, in viewport coordinates. */
interface Wire {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  hit: boolean;
  /** Path of a loop back to the source, drawn instead of the line. */
  loop?: string;
  /** Over empty space: dropping adds a new connected block. */
  fresh?: boolean;
  /** Over another subgraph: dropping moves the shape into it (its title). */
  into?: string;
  /** Out of the shape's own subgraph: dropping offers to move it out too. */
  out?: boolean;
}

/** Renders a flowchart or sequence diagram fence. Editable flowcharts get popovers and drag-to-connect. */
export function MermaidBlock({ code: text, diagram, place }: { code: string; diagram?: EditableDiagram; place?: { nodeId: string; no: number } }) {
  // Image shapes show pictures from the canvas's files: the picture gets their addresses
  const assetUrl = useContext(MarkdownActionsContext)?.assetUrl;
  const code = useMemo(() => withCanvasPictures(text, assetUrl), [text, assetUrl]);
  const dark = useDark();
  const layout = useDiagramLayout();
  const ownFlow = useMemo(() => !!ownFlowchart(code), [code]);
  const { places: manualPlaces, set: setPlaces } = useFlowPlaces(ownFlow ? place : undefined, !!diagram);
  const free = ownFlow && manualPlaces ? JSON.stringify(manualPlaces) : '';
  // The picture on screen and the text it came from; a new one replaces it only once it has rendered
  const [shown, setShown] = useState<Picture | undefined>(() => firstPicture(code, dark, layout, place, free));
  const svg = shown?.svg;
  const [error, setError] = useState<string>();
  /** The error has lasted ERROR_DELAY: the last good picture shows it. */
  const [stale, setStale] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const shownRef = useRef(shown);
  const wanted = useRef({ code, dark, layout, free });
  const runner = useRef<LatestRunner<Job, string>>(undefined);
  const [pop, setPop] = useState<PopoverTarget>();
  const popLabel = useRef<string | undefined>(undefined);
  const popBack = useRef<string | undefined>(undefined);
  const [shownAgain, setShownAgain] = useState(0);
  const [picking, setPicking] = useState<number>();
  const [wire, setWire] = useState<Wire>();
  const afterDrag = useRef(false);
  /** A popover was open when this click began: the click only closes it. */
  const closingClick = useRef(false);
  /** Ids before an edit that adds a block; once it renders, its popover opens so it can be named. */
  /** A block just added; `spot`: in Freeflow, where it goes (the click or the drop), `placed` once it's there. */
  const pendingNew = useRef<{ before: Set<string>; groups: Set<string>; at: number; spot?: { x: number; y: number }; placed?: string } | undefined>(undefined);
  const model = useMemo(() => (diagram ? diagramModel(diagram.block) : undefined), [diagram]);
  const byMermaidId = useMemo(() => new Map([...(model?.mermaidIds ?? [])].map(([id, mid]) => [mid, id])), [model]);

  // Flowchart shapes are `…-flowchart-<id>-<n>`
  const nodeAt = useCallback((el: Element) => {
    const g = el.closest(SHAPE_G);
    const mid = g && /-flowchart-(.+)-\d+$/.exec(g.id)?.[1];
    const id = mid ? byMermaidId.get(mid) : undefined;
    return g && id ? { g, id } : undefined;
  }, [byMermaidId]);

  useLayoutEffect(() => {
    shownRef.current = shown;
  });

  const hereRef = useRef<string | undefined>(undefined);
  // Shapes painted done, so one that just got there pops
  const doneShapes = useRef<Set<string>>(undefined);
  const lensFocus = useRef<LensFocus | undefined>(undefined);
  // One render at a time; the newest text waits its turn. The swap happens in one go (flushSync), so no frame shows
  // the box empty, and the old picture fades out on top
  useEffect(() => {
    const r = new LatestRunner<Job, string>(
      (job) => {
        const known = pictures.get(pictureKey(job.dark, job.layout, job.code, job.free));
        return known ? Promise.resolve(known) : renderSvg(job.code, job.layout, hereRef.current, job.free);
      },
      (job, out, latest) => {
        if (out instanceof Error) {
          if (latest && same(job, wanted.current)) setError(out.message);
          return;
        }
        const next = { svg: out, code: job.code, dark: job.dark, layout: job.layout, ...(job.free ? { free: job.free } : {}) };
        pictures.set(pictureKey(job.dark, job.layout, job.code, job.free), out);
        if (job.place) places.set(placeKey(job.dark, job.layout, job.place), next);
        const now = shownRef.current;
        if (now && same(now, wanted.current)) return;
        const frame = box.current?.parentElement;
        const old = box.current?.querySelector<SVGSVGElement>(':scope > svg');
        // A Lanka flowchart re-laid in the same theme glides; other pictures dissolve. A new theme fades as a whole
        // (lookChange): the old picture stays out of it
        const gliding = old && now?.svg !== out && now?.dark === job.dark && old.classList.contains('lk-flow') && flows.get(/^<svg id="([^"]+)"/.exec(out)?.[1] ?? '') ? motionMs(GLIDE_MS) : 0;
        const from = gliding && old ? screenPlaces(old) : undefined;
        const ms = !gliding && old && now?.svg !== out && now?.dark === job.dark ? FADE_MS : 0;
        const at = frame && old && ms ? placeOf(frame, old) : undefined;
        const focused = document.activeElement?.closest?.('.lk-lens, .lk-glass-more');
        lensFocus.current = focused && box.current?.contains(focused) ? { shape: focused.getAttribute('data-shape') ?? '', more: focused.classList.contains('lk-glass-more') } : undefined;
        flushSync(() => {
          setShown(next);
          setError(undefined);
        });
        if (frame?.isConnected && old && at && !old.isConnected) fadeOut(frame, old, at, ms);
        const drawn = box.current?.querySelector<SVGSVGElement>(':scope > svg');
        if (from && drawn && drawn !== old) glide(drawn, from, gliding);
      },
    );
    runner.current = r;
    return () => {
      r.dispose();
      runner.current = undefined;
    };
  }, []);

  const nodeId = place?.nodeId;
  const no = place?.no;
  useEffect(() => {
    wanted.current = { code, dark, layout, free };
    const now = shownRef.current;
    if (now && same(now, wanted.current)) {
      setError(undefined);
      return;
    }
    runner.current?.push({ code, dark, layout, free, ...(nodeId !== undefined && no !== undefined ? { place: { nodeId, no } } : {}) });
  }, [code, dark, layout, free, nodeId, no]);

  // A text someone is still typing fails for a moment; the picture stays, and says so only if the error lasts
  useEffect(() => {
    if (!error || !svg) {
      setStale(false);
      return;
    }
    const t = setTimeout(() => setStale(true), ERROR_DELAY);
    return () => clearTimeout(t);
  }, [error, svg]);

  // Wider, invisible click targets on arrows; shapes get a connect handle and stay out of the canvas's own dragging
  const editable = !!model;
  const hasPicture = !!svg;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let hidden = !el.offsetWidth;
    const watch = new ResizeObserver(() => {
      const now = !el.offsetWidth;
      if (hidden && !now) setShownAgain((n) => n + 1);
      hidden = now;
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [hasPicture]);
  useLayoutEffect(() => {
    if (!editable || !box.current || !box.current.offsetWidth) return;
    box.current.querySelectorAll('.lk-edge-hit, .lk-node-handle').forEach((el) => el.remove());
    for (const path of box.current.querySelectorAll<SVGPathElement>('path[data-edge="true"]:not(.lk-edge-hit)')) {
      const hit = path.cloneNode() as SVGPathElement;
      for (const a of ['id', 'style', 'marker-end', 'marker-start']) hit.removeAttribute(a);
      hit.setAttribute('class', 'lk-edge-hit');
      path.after(hit);
    }
    for (const g of box.current.querySelectorAll<SVGGElement>(SHAPE_G)) {
      if (!nodeAt(g)) continue;
      g.classList.add('nodrag', 'nopan');
      const b = g.getBBox();
      // Small arrows pointing out of each side, nudging outwards: drag from the shape to connect
      const sides = [
        [b.x + b.width / 2, b.y, -90],
        [b.x + b.width, b.y + b.height / 2, 0],
        [b.x + b.width / 2, b.y + b.height, 90],
        [b.x, b.y + b.height / 2, 180],
      ];
      for (const [cx, cy, turn] of sides) {
        const handle = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        handle.setAttribute('class', 'lk-node-handle');
        handle.setAttribute('transform', `translate(${cx} ${cy}) rotate(${turn})`);
        const hit = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        hit.setAttribute('r', '8');
        const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        arrow.setAttribute('d', 'M 2 -4 L 7 0 L 2 4');
        handle.append(hit, arrow);
        g.append(handle);
      }
    }
  }, [svg, editable, nodeAt]);

  // Spec tracking: states, owners and votes, for viewers too
  const votesApi = useContext(VotesContext);
  const shapeVotes = useMemo(() => {
    const m = new Map<string, { count: number; mine: boolean }>();
    if (!place || !votesApi) return m;
    const prefix = `${place.no}:`;
    for (const v of votesApi.byKey.values()) if (v.nodeId === place.nodeId && v.key.startsWith(prefix)) m.set(v.key.slice(prefix.length), { count: v.count, mine: v.mine });
    return m;
  }, [place, votesApi]);
  const newShapes = useContext(NewShapesContext);
  const fresh = place && newShapes ? newShapes(place.nodeId, place.no) : undefined;
  const itemLinks = useItemLinks();
  const blockedShapes = useMemo(() => {
    const out = new Set<string>();
    if (!place || !itemLinks) return out;
    const prefix = `${itemLinks.canvasId}/${place.nodeId}/${place.no}:`;
    for (const [k, r] of itemLinks.relations) if (r.blocked && k.startsWith(prefix)) out.add(k.slice(prefix.length));
    return out;
  }, [place, itemLinks]);
  const blockedKey = [...blockedShapes].join(',');
  const shownCode = shown?.code;
  const canvasCtx = useContext(CanvasContext);
  const here = canvasCtx?.canvasId;
  const lensable = !!place && !!here;
  hereRef.current = here;
  const repoLinked = !!useRepoContext();
  const lensIds = useMemo(() => (lensable && shownCode && /canvas/i.test(shownCode) ? [...new Set(trackLinesOf(shownCode).flatMap((l) => (l.canvas && l.canvas !== here ? [l.canvas] : [])))] : []), [shownCode, here, lensable]);
  const outlines = useOutlines(lensIds);
  const [lensNote, setLensNote] = useState<string>();
  useLayoutEffect(() => {
    // Nothing measures under `display: none` (a window filling the main area): it paints when it shows
    if (!box.current || shownCode === undefined || !box.current.offsetWidth) return;
    paintFrames(box.current, shownCode);
    paintMarks(box.current, shownCode);
    paintArrowTypes(box.current, shownCode);
    doneShapes.current = paintTracking(box.current, shownCode, undefined, shapeVotes, blockedKey ? new Set(blockedKey.split(',')) : undefined, doneShapes.current);
    paintFiles(box.current, shownCode, repoLinked);
    paintNew(box.current, shownCode, fresh);
    if (place) paintLens(box.current, shownCode, outlines, here, editable, lensFocus.current);
    lensFocus.current = undefined;
  }, [svg, shownCode, shapeVotes, fresh, blockedKey, outlines, editable, repoLinked, shownAgain]); // eslint-disable-line react-hooks/exhaustive-deps

  /** A lens: into its canvas, or a word on why not. */
  const openLens = (g: SVGGElement) => {
    const target = g.dataset.canvas;
    if (!target || !here || !place) return;
    if (g.dataset.state === 'locked') return setLensNote("You can't open the canvas inside this shape. Ask someone who can to share it");
    if (g.dataset.state === 'gone') return setLensNote('The canvas inside this shape is in the trash');
    enterLens(here, target, { nodeId: place.nodeId, no: place.no, ...(g.dataset.shape ? { shape: g.dataset.shape } : {}) });
  };
  useEffect(() => {
    if (!lensNote) return;
    const t = setTimeout(() => setLensNote(undefined), 4000);
    return () => clearTimeout(t);
  }, [lensNote]);

  /** What the popover's state row edits for a target: its shape and current facts. */
  const trackLines = useMemo(() => new Map(trackLinesOf(diagram?.block.kind === 'mermaid' ? diagram.block.body : '').map((l) => [l.id, l])), [diagram]);
  const trackFor = (t: PopoverTarget): ShapeTrack | undefined => {
    if ((t.kind !== 'node' && t.kind !== 'group') || !model) return undefined;
    const id = t.id;
    const line = trackLines.get(id);
    const { links: _links, ...facts } = line ? trackFactsOf(line) : { links: [] };
    const v = place && votesApi ? votesApi.byKey.get(`${place.nodeId}/${place.no}:${id}`) : undefined;
    return {
      shape: id,
      facts,
      label: model.nodes.find((n) => n.id === id)?.label ?? model.groups?.find((g) => g.id === id)?.label ?? id,
      ...(place && votesApi
        ? { vote: { count: v?.count ?? 0, mine: !!v?.mine, voters: v?.voters.map((x) => x.name) ?? [], open: facts.state === 'not-planned', toggle: () => votesApi.toggle(place.nodeId, `${place.no}:${id}`) } }
        : {}),
      ...(line?.canvas ? { canvas: line.canvas } : {}),
      ...(line?.mark ? { mark: line.mark } : {}),
      ...(place ? { nodeId: place.nodeId, key: `${place.no}:${id}`, itemKey: `${place.no}:${id}` } : {}),
    };
  };

  const ids = () => model?.nodes.map((n) => n.id) ?? [];

  /** A screen point in the drawn picture's own units. */
  const spotAt = (x: number, y: number) => {
    const svg = box.current?.querySelector<SVGSVGElement>(':scope > svg');
    const v = svg?.viewBox.baseVal;
    if (!svg || !v?.width) return undefined;
    const r = svg.getBoundingClientRect();
    const k = r.width / v.width || 1;
    return { x: Math.round(v.x + (x - r.left) / k), y: Math.round(v.y + (y - r.top) / k) };
  };

  /** Applies an edit; for one that adds a block, opens the new block's popover once it renders. */
  const apply = (edit: DiagramEdit) => {
    if (!diagram) return;
    if (edit.op === 'add' || edit.op === 'addNode' || edit.op === 'addGroup') {
      const from = (edit.op === 'addNode' && pop?.kind === 'empty') || (edit.op === 'add' && pop?.kind === 'connect') ? pop.anchor : undefined;
      const spot = from && manualPlaces && setPlaces ? spotAt(from.left, from.top) : undefined;
      pendingNew.current = { before: new Set(ids()), groups: new Set(model?.groups?.map((g) => g.id)), at: Date.now(), ...(spot ? { spot } : {}) };
    }
    diagram.apply(edit);
  };

  useEffect(() => {
    const p = pendingNew.current;
    // The model can advance before the asynchronous SVG render finishes.
    if (!p || !box.current || shownCode !== code) return;
    if (Date.now() - p.at > 5000) {
      pendingNew.current = undefined;
      return;
    }
    const group = model?.groups?.find((g) => !p.groups.has(g.id));
    const cluster = group && box.current.querySelector(`g.cluster[id$="-${CSS.escape(group.id)}"]`);
    if (group && cluster) {
      pendingNew.current = undefined;
      setPop({ kind: 'group', id: group.id, anchor: cluster.getBoundingClientRect() });
      return;
    }
    const id = model?.nodes.find((x) => !p.before.has(x.id))?.id;
    if (!id) return;
    if (p.spot && p.placed !== id && manualPlaces && setPlaces) {
      p.placed = id;
      setPlaces({ ...manualPlaces, [id]: p.spot });
      return;
    }
    const el = [...box.current.querySelectorAll(SHAPE_G)].find((g) => nodeAt(g)?.id === id);
    if (!el) return;
    pendingNew.current = undefined;
    setPop({ kind: 'node', id, anchor: el.getBoundingClientRect(), fresh: true });
  }, [svg, shownCode, code, model, nodeAt, manualPlaces, setPlaces]);

  /** The subgraph (with an id) whose box holds `el`, innermost first. */
  const groupAt = (el: Element | null) => {
    const g = el?.closest('g.cluster');
    const id = g && box.current?.contains(g) ? /^lk-mermaid-[a-z0-9]+-(.+)$/.exec(g.id)?.[1] : undefined;
    // A subgraph named only by its title has no id an edit could use
    return g && id && model?.groups?.some((x) => x.id === id && !x.anon) ? { g, id } : undefined;
  };

  /** A shape within SNAP px of the pointer, so a drop needn't land exactly on it. */
  const nearest = (x: number, y: number) => {
    let best: { g: Element; id: string } | undefined;
    let bestD = SNAP;
    for (const el of box.current?.querySelectorAll(SHAPE_G) ?? []) {
      const hit = nodeAt(el);
      if (!hit) continue;
      const r = el.getBoundingClientRect();
      const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
      if (d < bestD) [best, bestD] = [hit, d];
    }
    return best;
  };

  const edgeAt = (el: Element) => {
    const hit = el.closest('path[data-edge="true"], .lk-edge-hit, .lk-arrow-symbol');
    const dataId = hit?.getAttribute('data-id') ?? el.closest('g.edgeLabel')?.querySelector('[data-id]')?.getAttribute('data-id');
    const edge = dataId ? model?.edges.find((e) => e.mermaidId === dataId) : undefined;
    return edge ? { el: (hit ?? el.closest('g.edgeLabel'))!, edge } : undefined;
  };

  // Drag from a shape and drop on another to add an arrow; out and back onto the same shape adds a loop; empty space adds a new block.
  // A click without moving still opens the popover
  const onPointerDown = (e: React.PointerEvent) => {
    closingClick.current = !!pop;
    if (!model || !diagram || e.button !== 0 || picking !== undefined) return;
    if ((e.target as Element).closest('.lk-glass-more')) return;
    const source = nodeAt(e.target as Element);
    if (!source) return;
    // Freeflow: the shape itself moves; its handles still connect
    const drawn = box.current?.querySelector<SVGSVGElement>(':scope > svg');
    const flow = flowOf(drawn);
    if (flow && drawn && manualPlaces && setPlaces && !(e.target as Element).closest('.lk-node-handle')) return moveShape(e, source.g as SVGGElement, drawn, flow, setPlaces);
    const r = source.g.getBoundingClientRect();
    const [x1, y1] = [r.left + r.width / 2, r.top + r.height / 2];
    const [sx, sy] = [e.clientX, e.clientY];
    let live = false;
    let left = false;
    let over: { g: Element; id: string } | undefined;
    let into: { g: Element; id: string } | undefined;
    const home = model.nodes.find((n) => n.id === source.id)?.group;
    const homeBox = home ? box.current?.querySelector(`g.cluster[id$="-${CSS.escape(home)}"]`)?.getBoundingClientRect() : undefined;
    /** Out of its own subgraph's box: the shape can move out as well. */
    const outside = (x: number, y: number) => !!homeBox && (x < homeBox.left || x > homeBox.right || y < homeBox.top || y > homeBox.bottom);
    let leaving = false;
    /** Over empty space inside another subgraph: the shape can move in. */
    const intoAt = (x: number, y: number) => {
      const g = groupAt(document.elementFromPoint(x, y));
      return g && g.id !== home ? g : undefined;
    };
    const target = (x: number, y: number) => {
      const el = document.elementFromPoint(x, y);
      const direct = el && box.current?.contains(el) ? nodeAt(el) : undefined;
      // No snapping over another subgraph's empty space: dropping there moves the shape in
      const n = direct ?? (intoAt(x, y) ? undefined : nearest(x, y));
      if (n?.id !== source.id) left = true;
      return n && (n.id !== source.id || left) ? n : undefined;
    };
    const loopPath = () => `M ${r.right - r.width * 0.25} ${r.top} C ${r.right + 10} ${r.top - 46}, ${r.right + 46} ${r.top - 6}, ${r.right} ${r.top + r.height * 0.35}`;
    const move = (ev: PointerEvent) => {
      if (!live && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
      if (!live) source.g.classList.add('is-source');
      live = true;
      const next = target(ev.clientX, ev.clientY);
      if (next?.g !== over?.g) {
        over?.g.classList.remove('is-target');
        if (next?.g !== source.g) next?.g.classList.add('is-target');
        over = next;
      }
      const loop = next?.id === source.id ? loopPath() : undefined;
      const g = left && !next ? intoAt(ev.clientX, ev.clientY) : undefined;
      if (g?.g !== into?.g) {
        into?.g.classList.remove('is-target');
        g?.g.classList.add('is-target');
        into = g;
      }
      const title = g && model.groups?.find((x) => x.id === g.id)?.label.replace(/<br\s*\/?>/gi, ' ');
      leaving = left && !next && !g && outside(ev.clientX, ev.clientY);
      setWire({ x1, y1, x2: ev.clientX, y2: ev.clientY, hit: !!next || !!g, loop, fresh: left && !next && !g, into: title, out: leaving });
    };
    const finish = (to?: string, y = 0, fresh = false, x = 0) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', esc, true);
      source.g.classList.remove('is-source');
      over?.g.classList.remove('is-target');
      into?.g.classList.remove('is-target');
      setWire(undefined);
      if (!live) return;
      afterDrag.current = true;
      setTimeout(() => (afterDrag.current = false));
      if (to) diagram.apply({ op: 'connect', from: source.id, to });
      else if (fresh && into) diagram.apply({ op: 'moveToGroup', id: source.id, group: into.id });
      // Empty space: ask which block first (or, out of its subgraph, whether to move out); clicking away cancels
      else if (fresh) setPop({ kind: 'connect', from: source.id, anchor: new DOMRect(x, y, 0, 0), ...(leaving && home ? { out: home } : {}) });
    };
    const up = (ev: PointerEvent) => {
      const to = live ? target(ev.clientX, ev.clientY) : undefined;
      finish(to?.id, ev.clientY, live && left && !to, ev.clientX);
    };
    const cancel = () => finish();
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || !live) return;
      ev.stopPropagation();
      finish();
      // The release that follows isn't a click: on glass it would go in
      const swallow = (c: Event) => c.stopPropagation();
      window.addEventListener('click', swallow, { capture: true, once: true });
      window.addEventListener('pointerup', () => setTimeout(() => window.removeEventListener('click', swallow, true)), { once: true });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', esc, true);
  };

  /** Freeflow: drags a shape to a place of its own; arrows and subgraphs follow live, the place is kept on release. */
  const moveShape = (e: React.PointerEvent, g: SVGGElement, svg: SVGSVGElement, flow: FlowPicture, save: (p: FlowPlaces) => void) => {
    const id = g.dataset.flowNode;
    const b = id ? flow.layout.nodes.get(id) : undefined;
    if (!id || !b) return;
    const k = svg.getBoundingClientRect().width / (svg.viewBox.baseVal.width || 1) || 1;
    const [sx, sy] = [e.clientX, e.clientY];
    const start = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    let next: FlowPlaces | undefined;
    const move = (ev: PointerEvent) => {
      if (!next && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
      box.current?.classList.add('is-moving');
      next = { ...placesOf(flow.layout), [id]: { x: Math.round(start.x + (ev.clientX - sx) / k), y: Math.round(start.y + (ev.clientY - sy) / k) } };
      patchFlow(svg, freeLayout(flow.model, flow.ordered, next, flowMeasure));
    };
    const finish = (keep: boolean) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', esc, true);
      box.current?.classList.remove('is-moving');
      if (!next) return;
      afterDrag.current = true;
      setTimeout(() => (afterDrag.current = false));
      if (keep) save(next);
      else patchFlow(svg, flow.layout);
    };
    const up = () => finish(true);
    const cancel = () => finish(false);
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || !next) return;
      ev.stopPropagation();
      finish(false);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', esc, true);
  };

  /** Ordered → Freeflow keeps the picture as it is; back to Ordered lays it out again, after a word (undo brings the places back). */
  const setMode = async (mode: 'ordered' | 'free') => {
    const set = setPlaces;
    if (!set || (mode === 'free') === !!manualPlaces) return;
    if (mode === 'free') {
      const flow = flowOf(box.current?.querySelector(':scope > svg'));
      if (flow) set(placesOf(flow.layout));
      return;
    }
    if (await askConfirm('Lay this diagram out in order again? The places you moved its shapes to go; Undo brings them back.', { ok: 'Lay out in order' })) set(undefined);
  };

  /** The popover a click opens on other shapes. */
  const editGlass = (g: SVGGElement) => {
    const anchor = (g.querySelector(':scope > .lk-lens') ?? g).getBoundingClientRect();
    const node = nodeAt(g);
    const group = node ? undefined : groupAt(g);
    popBack.current = g.querySelector('.lk-glass-more')?.getAttribute('data-shape') ?? undefined;
    if (node) setPop({ kind: 'node', id: node.id, anchor });
    else if (group) setPop({ kind: 'group', id: group.id, anchor });
  };

  const onClick = (e: React.MouseEvent) => {
    // A shape that holds a canvas: a click goes in, its ⋯ opens what a click opens on other shapes
    const glass = (e.target as Element).closest<SVGGElement>('.lk-lens-host');
    if (glass && (e.target as Element).closest('.lk-glass-more')) {
      e.stopPropagation();
      editGlass(glass);
      return;
    }
    const lens = glass?.querySelector<SVGGElement>(':scope > .lk-lens');
    // A shape with a `click` link opens it where nothing else uses the click
    const linked = (e.target as Element).closest<SVGGElement>('[data-href]');
    if (linked && !model && !glass) {
      e.stopPropagation();
      window.open(linked.dataset.href, '_blank', 'noopener,noreferrer');
      return;
    }
    if (lens && picking === undefined) {
      e.stopPropagation();
      if (!afterDrag.current) openLens(lens);
      return;
    }
    if (!model || !diagram) return;
    if (afterDrag.current) {
      e.stopPropagation();
      return;
    }
    const target = e.target as Element;
    const node = nodeAt(target);
    if (picking !== undefined) {
      e.stopPropagation();
      if (node) diagram.apply({ op: 'reconnect', edge: picking, to: node.id });
      setPicking(undefined);
      return;
    }
    if (node) {
      e.stopPropagation();
      setPop({ kind: 'node', id: node.id, anchor: node.g.getBoundingClientRect() });
      return;
    }
    const edge = edgeAt(target);
    if (edge) {
      e.stopPropagation();
      setPop({ kind: 'edge', index: edge.edge.index, anchor: edge.el.getBoundingClientRect() });
      return;
    }
    // A subgraph's box opens its popover; other empty space offers a new block (a double-click still edits the note)
    if (closingClick.current) return;
    const group = groupAt(target);
    setPop(group ? { kind: 'group', id: group.id, anchor: group.g.getBoundingClientRect() } : { kind: 'empty', anchor: new DOMRect(e.clientX, e.clientY, 0, 0) });
  };

  useEffect(() => {
    if (picking === undefined) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setPicking(undefined);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [picking]);

  const close = useCallback(() => {
    setPop(undefined);
    const back = popBack.current;
    popBack.current = undefined;
    if (!back) return;
    setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      box.current?.querySelector<SVGElement>(`.lk-glass-more[data-shape="${CSS.escape(back)}"]`)?.focus({ preventScroll: true });
    });
  }, []);

  // The shape behind an open popover can go (someone else removed it) or change id (in `{ a -> b }` the name is the id, and an edit makes it Mermaid)
  const popNode = pop?.kind === 'node' ? model?.nodes.find((n) => n.id === pop.id) : undefined;
  if (popNode) popLabel.current = popNode.label;
  useEffect(() => {
    if (!pop || !model) return;
    if (pop.kind === 'edge' && !model.edges[pop.index]) setPop(undefined);
    if (pop.kind === 'group' && !model.groups?.some((g) => g.id === pop.id)) setPop(undefined);
    if (pop.kind === 'node' && !model.nodes.some((n) => n.id === pop.id)) {
      const same = model.nodes.find((n) => n.label === popLabel.current);
      setPop(same ? { ...pop, id: same.id } : undefined);
    }
  }, [model, pop]);

  if (!svg && error) {
    return (
      <div className="mermaid-error">
        <div className="mermaid-error-msg">Diagram error: {error.split('\n')[0]}</div>
        <pre>{code}</pre>
      </div>
    );
  }
  if (!svg) return <div className="mermaid mermaid-loading"><Loading label="Rendering diagram…" /></div>;
  return (
    <>
      <div className="mermaid-frame">
        <div
          ref={box}
          className={`mermaid ${editable ? 'is-editable' : ''} ${picking !== undefined ? 'is-picking' : ''} ${wire ? 'is-wiring' : ''} ${stale ? 'is-stale' : ''}`}
          data-no={place?.no}
          onPointerDown={onPointerDown}
          onClick={onClick}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            const target = e.target as Element;
            const more = target.closest('.lk-glass-more');
            const lens = target.closest<SVGGElement>('.lk-lens');
            if (!more && !lens) return;
            e.preventDefault();
            e.stopPropagation();
            if (lens) openLens(lens);
            else editGlass(target.closest<SVGGElement>('.lk-lens-host')!);
          }}
          onDoubleClick={(e) => {
            if (editable && (nodeAt(e.target as Element) || edgeAt(e.target as Element))) e.stopPropagation();
          }}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </div>
      {stale && error && (
        <div className="mermaid-stale-msg" role="status">
          Diagram error: {error.split('\n')[0]} · The last version that worked is shown
        </div>
      )}
      {picking !== undefined && <div className="dg-hint">Click the new target shape (Esc cancels)</div>}
      {lensNote && (
        <div className="dg-hint" role="status">
          {lensNote}
        </div>
      )}
      {wire &&
        createPortal(
          <svg className={`dg-wire ${wire.hit ? 'is-hit' : ''}`} aria-hidden>
            <defs>
              <marker id="dg-wire-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0,0 L10,5 L0,10 z" />
              </marker>
            </defs>
            {wire.loop ? <path className="dg-loop" d={wire.loop} markerEnd="url(#dg-wire-head)" /> : <line x1={wire.x1} y1={wire.y1} x2={wire.x2} y2={wire.y2} markerEnd="url(#dg-wire-head)" />}
            {(wire.fresh || wire.into) && <WireTag x={wire.x2} y={wire.y2} text={wire.into ? `Move into ${wire.into}` : wire.out ? '+ New or move out' : '+ New'} />}
          </svg>,
          document.body,
        )}
      {pop && editable && diagram && (
        <DiagramPopover
          target={pop}
          model={model}
          canGroup={diagram.block.kind !== 'shorthand'}
          track={trackFor(pop)}
          onEdit={(e) => {
            if (e.op === 'rename') popLabel.current = e.label;
            apply(e);
          }}
          onPickTarget={(i) => (setPop(undefined), setPicking(i))}
          {...(ownFlow && setPlaces ? { layout: { free: !!manualPlaces, onPick: (m: 'ordered' | 'free') => (setPop(undefined), void setMode(m)) } } : {})}
          onClose={close}
        />
      )}
    </>
  );
}

/** The dashed label at the end of a dragged wire. */
function WireTag({ x, y, text }: { x: number; y: number; text: string }) {
  const w = 16 + text.length * 7.3;
  return (
    <g className="dg-new">
      <rect x={x + 6} y={y - 13} width={w} height={26} rx={6} />
      <text x={x + 6 + w / 2} y={y + 4}>
        {text}
      </text>
    </g>
  );
}
