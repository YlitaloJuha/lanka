// A drag handle on a panel's inner edge. `edge`: which side of the panel it sits on (`top` resizes the height).
// Double-click goes back to the default size.

const clamp = (w: number, min: number, max: number) => Math.round(Math.min(max, Math.max(min, w)));

export function ResizeHandle(p: { edge: 'left' | 'right' | 'top'; width: number; min: number; max: number; initial: number; onWidth(w: number, done: boolean): void }) {
  const vertical = p.edge === 'top';
  return (
    <div
      className={`resize-handle is-${p.edge}`}
      role="separator"
      aria-orientation={vertical ? 'horizontal' : 'vertical'}
      title={`Drag to resize · double-click for the default ${vertical ? 'height' : 'width'}`}
      onDoubleClick={() => p.onWidth(p.initial, true)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const el = e.currentTarget;
        const x0 = vertical ? e.clientY : e.clientX;
        const w0 = p.width;
        const at = (x: number) => clamp(w0 + (p.edge === 'right' ? x - x0 : x0 - x), p.min, p.max);
        const pos = (ev: PointerEvent) => (vertical ? ev.clientY : ev.clientX);
        el.setPointerCapture(e.pointerId);
        document.body.classList.add(vertical ? 'is-resizing-rows' : 'is-resizing');
        const move = (ev: PointerEvent) => p.onWidth(at(pos(ev)), false);
        const up = (ev: PointerEvent) => {
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
          document.body.classList.remove('is-resizing', 'is-resizing-rows');
          p.onWidth(at(pos(ev)), true);
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
      }}
    />
  );
}
