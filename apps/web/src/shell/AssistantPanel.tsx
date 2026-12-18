// The shell saves dimensions, while reopening centres the Assistant.
import { useLayoutEffect, useRef, useState } from 'react';
import { ResizeHandle } from '../ui/ResizeHandle.tsx';
import { useShell } from './context.tsx';
import { SIZES } from './frame.ts';

const inset = 12;
const fit = (value: number, max: number) => Math.max(inset, Math.min(value, max - inset));

export function AssistantPanel() {
  const shell = useShell();
  const panel = useRef<HTMLElement>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const [position, setPosition] = useState<{ left: number; bottom: number }>();
  useLayoutEffect(() => {
    const el = panel.current!;
    const parent = el.parentElement!;
    // The page shrinks when a sync review banner appears above it.
    const page = parent.querySelector<HTMLElement>('.shell-page') ?? parent;
    const measure = () => setRoom({ width: page.clientWidth, height: page.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    measure();
    // The title lives in a React portal, so listen on the actual DOM parent.
    const handle = (event: MouseEvent) => event.target instanceof Element && !event.target.closest('button, input, a, textarea') && event.target.closest('.conv-head, .msg-top');
    const reset = (event: MouseEvent) => { if (handle(event)) setPosition(undefined); };
    const start = (event: PointerEvent) => {
      const grip = handle(event);
      if (event.button !== 0 || !(grip instanceof HTMLElement)) return;
      event.preventDefault();
      const left = el.offsetLeft;
      const bottom = parent.clientHeight - el.offsetTop - el.offsetHeight;
      const scale = parent.getBoundingClientRect().width / parent.offsetWidth;
      const move = (e: PointerEvent) => setPosition({
        left: fit(left + (e.clientX - event.clientX) / scale, parent.clientWidth - el.offsetWidth),
        bottom: fit(bottom - (e.clientY - event.clientY) / scale, page.clientHeight - el.offsetHeight),
      });
      grip.setPointerCapture(event.pointerId);
      grip.addEventListener('pointermove', move);
      grip.addEventListener('lostpointercapture', () => grip.removeEventListener('pointermove', move), { once: true });
    };
    el.addEventListener('pointerdown', start);
    el.addEventListener('dblclick', reset);
    return () => {
      observer.disconnect();
      el.removeEventListener('pointerdown', start);
      el.removeEventListener('dblclick', reset);
    };
  }, []);
  const compact = shell.frame.assistant === 'collapsed';
  const previous = useRef(compact);
  useLayoutEffect(() => {
    if (compact && !previous.current) panel.current?.querySelector<HTMLButtonElement>('.chat-expand')?.focus({ preventScroll: true });
    previous.current = compact;
  }, [compact]);
  const maxWidth = Math.min(SIZES.assistantWidth.max, room.width - 2 * inset);
  const maxHeight = Math.min(SIZES.assistant.max, room.height - 2 * inset);
  const width = Math.max(0, Math.min(shell.frame.size.assistantWidth, maxWidth));
  const height = Math.max(0, Math.min(shell.frame.size.assistant, maxHeight));
  const left = fit(position?.left ?? (room.width - width) / 2, room.width - width);
  const bottom = fit(position?.bottom ?? 18, room.height - height);
  return (
    <aside ref={panel} className={compact ? 'assistant is-compact' : 'assistant'} data-panel="assistant" aria-label="Assistant" tabIndex={-1} style={compact ? undefined : { width, height, left, bottom }}>
      {!compact && <ResizeHandle edge="top" width={height} {...SIZES.assistant} max={maxHeight} onWidth={(v) => shell.setSize('assistant', v)} />}
      {!compact && <ResizeHandle edge="right" width={width} {...SIZES.assistantWidth} max={maxWidth} onWidth={(v) => {
        setPosition({ left, bottom });
        shell.setSize('assistantWidth', v);
      }} />}
      <section className="assistant-in" aria-label="Assistant">
        <div className="assistant-body" ref={shell.slotRef('assistant')} />
      </section>
    </aside>
  );
}
