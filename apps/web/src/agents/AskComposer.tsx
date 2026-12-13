// The focus tools shared by agent chats and earlier asks: none means the whole canvas; the selection, what's on screen,
// or a picked area point at part of it.

import { Monitor, ScanSearch, SquareDashedMousePointer, X } from 'lucide-react';
import type { CanvasArea } from '@lanka/core';
import { areaInView, asking, useAsking } from './asks.ts';

export const describe = (a: CanvasArea) => (a.nodeIds.length ? `${a.nodeIds.length} ${a.nodeIds.length === 1 ? 'note' : 'notes'}` : 'An empty area');

/** The focus chip and its buttons, shared by a new ask and a reply: none means the whole canvas. */
export function FocusTools({ canvasId, area, canPick = true }: { canvasId: string; area?: CanvasArea; canPick?: boolean }) {
  const { picking } = useAsking();
  const isPicking = picking === canvasId;
  const onScreen = () => {
    const seen = areaInView(canvasId);
    if (seen) asking.picked(canvasId, seen);
  };
  return (
    <>
      {area ? (
        <span className="chat-pending-file ask-chip" title="The focus shows on the canvas; the agent still gets every note">
          <ScanSearch size={12} /> Focus: {describe(area).toLowerCase()}
          <button className="icon" title="No focus: the whole canvas" aria-label="Remove the focus" onClick={() => asking.clear()}>
            <X size={11} />
          </button>
        </span>
      ) : null}
      <button
        className={`btn small ${isPicking ? 'is-open' : ''}`}
        aria-pressed={isPicking}
        disabled={!canPick}
        onClick={() => (isPicking ? asking.cancelPick() : asking.pick(canvasId))}
        title={canPick ? 'Drag over part of the canvas' : 'Open the canvas to pick an area'}
      >
        <SquareDashedMousePointer size={13} /> {isPicking ? 'Drag on the canvas · Esc cancels' : 'Pick area'}
      </button>
      <button className="btn small" disabled={!canPick} onClick={onScreen} title={canPick ? 'Focus on what the canvas shows now' : 'Open the canvas first'}>
        <Monitor size={13} /> On screen
      </button>
    </>
  );
}
