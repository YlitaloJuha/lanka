// The way out of a canvas that sits in a shape: the steps taken in this tab, else what the server knows holds it.

import { useEffect, useMemo, useState } from 'react';
import { CornerLeftUp } from 'lucide-react';
import type { CanvasCrumb } from '@lanka/core';
import { api } from '../api.ts';
import { useOutlines } from '../markdown/outlines.ts';
import { canvasPath, navigate } from '../router.ts';
import { onHint } from '../data/me.ts';
import { leaveLens, stepIsNew, trailTo } from '../markdown/lens.ts';

export interface LensWay {
  id: string;
  title: string;
  go(): void;
}

/** The canvas around this one, if you can open it yourself; `inside` is known at once, for the frame, the way out a moment later.
 *  `path`: the canvases around it, outermost first, for the page header. */
export function useLensWay(canvasId: string): { way?: LensWay; inside: boolean; path: LensWay[] } {
  const [known, setKnown] = useState<{ around: CanvasCrumb[]; holders: string[] }>();
  useEffect(() => {
    let on = true;
    const ask = () =>
      api
        .canvasAround(canvasId)
        .then((r) => on && setKnown(r))
        .catch(() => undefined);
    void ask();
    const off = onHint('library', () => void ask());
    return () => {
      on = false;
      off();
    };
  }, [canvasId]);
  const trail = useMemo(() => trailTo(canvasId), [canvasId]);
  const step = trail.at(-1);
  const nearest = known?.around.at(-1)?.id;
  const aroundIds = known?.around.map((c) => c.id) ?? [];
  const trailIds = trail.map((s) => s.canvasId);
  const seen = useOutlines([...new Set([...trailIds, ...aroundIds])]);
  // The way you came, while it still holds this canvas: a new one's note may not be saved yet
  const standing = step && (!known || stepIsNew(step) || known.holders.includes(step.canvasId));
  const shut = step && ['locked', 'gone'].includes(seen.get(step.canvasId)?.state ?? '');
  const up = step && standing && !shut ? step.canvasId : nearest;
  const outline = seen.get(up ?? '');
  const inside = !!up && outline?.state !== 'locked' && outline?.state !== 'gone';
  if (!up || outline?.state !== 'open') return { inside, path: [] };
  const go = () => leaveLens(canvasId, up);
  const path = (nearest === up ? aroundIds : trailIds).flatMap((id) => {
    const there = seen.get(id);
    if (there?.state !== 'open') return [];
    return [{ id, title: there.title ?? 'Untitled', go: id === up ? go : () => navigate(canvasPath(id)) }];
  });
  return { way: { id: up, title: outline.title ?? 'Untitled', go }, inside, path };
}

export function LensBack({ way }: { way: LensWay }) {
  return (
    <>
      <button type="button" className="lk-tool lk-lens-back" onClick={way.go} title={`Zoom out to ${way.title}, the canvas this one sits in`}>
        <CornerLeftUp size={15} aria-hidden />
        <span>{way.title}</span>
      </button>
      <span className="lk-sep" />
    </>
  );
}
