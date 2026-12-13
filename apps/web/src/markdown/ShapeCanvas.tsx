// The diagram popover's row for a canvas inside a shape: make one, pick one, go in, or take it out.

import { useContext, useState } from 'react';
import { CircleDot, CircleOff, Plus } from 'lucide-react';
import { LIMITS, type CanvasEntry } from '@lanka/core';
import { libraryNow } from '../data/library.ts';
import { api } from '../api.ts';
import { CanvasContext } from '../editor/canvas-context.ts';
import { announce } from '../ui/announce.ts';
import { askConfirm } from '../ui/confirm.tsx';
import { refreshOutline, useOutlines } from './outlines.ts';

export function ShapeCanvas({ canvas, label, onSet }: { canvas?: string; label?: string; onSet(canvas: string | null): void }) {
  const ctx = useContext(CanvasContext);
  const [busy, setBusy] = useState(false);
  const [choices, setChoices] = useState<CanvasEntry[]>();
  const outline = useOutlines(canvas ? [canvas] : []).get(canvas ?? '');
  const here = ctx?.canvasId;
  if (!here) return null;

  const add = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const made = await api.createCanvas({ ...(label?.trim() ? { title: label.trim().slice(0, LIMITS.title) } : {}), inside: here });
      onSet(made.id);
      announce(`Added ${made.title} inside this shape`);
    } catch (e) {
      void askConfirm(`Couldn't add a canvas: ${(e as Error).message}`, { ok: 'OK' });
    } finally {
      setBusy(false);
    }
  };

  const pick = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { canvases } = libraryNow();
      const mine = canvases.find((c) => c.id === here);
      setChoices(canvases.filter((c) => c.id !== here && c.projectId === mine?.projectId));
    } catch (e) {
      void askConfirm(`Couldn't list the canvases: ${(e as Error).message}`, { ok: 'OK' });
    } finally {
      setBusy(false);
    }
  };

  if (canvas) {
    const state = outline?.state;
    return (
      <div className="dg-row dg-lens-row">
        <span className="dg-lens-name" title={state === 'locked' ? "You can't open the canvas inside this shape" : state === 'gone' ? 'The canvas inside this shape is in the trash' : outline?.title}>
          <CircleDot size={13} aria-hidden /> {state === 'locked' ? 'A canvas you can’t open' : state === 'gone' ? 'In the trash' : (outline?.title ?? 'Canvas inside')}
        </span>
        <button
          type="button"
          className="dg-btn"
          title="Take the canvas out of this shape. The canvas stays in its project"
          onClick={() => {
            refreshOutline(canvas);
            onSet(null);
          }}
        >
          <CircleOff size={13} aria-hidden /> Take out
        </button>
      </div>
    );
  }
  if (choices) {
    return (
      <div className="dg-row">
        {choices.length ? (
          <select
            className="dg-input"
            aria-label="A canvas to put inside this shape"
            autoFocus
            defaultValue=""
            onChange={(e) => {
              if (e.target.value) onSet(e.target.value);
            }}
          >
            <option value="" disabled>
              Choose a canvas…
            </option>
            {choices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        ) : (
          <span className="dg-tip">No other canvases in this project</span>
        )}
      </div>
    );
  }
  return (
    <div className="dg-row">
      <button type="button" className="dg-btn" disabled={busy} title="Make a new canvas that lives inside this shape, with the same people as this one" onClick={() => void add()}>
        <Plus size={13} aria-hidden /> Add a canvas inside
      </button>
      <button type="button" className="dg-btn" disabled={busy} title="Put a canvas that already exists in this project inside this shape" onClick={() => void pick()}>
        <CircleDot size={13} aria-hidden /> Use a canvas…
      </button>
    </div>
  );
}
