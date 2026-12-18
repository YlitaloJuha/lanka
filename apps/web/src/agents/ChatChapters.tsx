import { useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { AgentChatMessage } from '@lanka/core';
import { reducedMotion } from '../motion.ts';

type Props = { messages: AgentChatMessage[]; scroller: RefObject<HTMLDivElement | null> };

/** A mark per question. Read the rendered reply for the preview so Markdown syntax and link destinations stay out of it. */
export function ChatChapters({ messages, scroller }: Props) {
  const turns = messages.filter(m => !m.byAgent);
  const tooltip = useId();
  const rail = useRef<HTMLElement>(null);
  const targets = useRef<HTMLElement[]>([]);
  const [active, setActive] = useState(0);
  const [preview, setPreview] = useState<{ index: number; top: number; answer: string }>();

  useLayoutEffect(() => {
    const scroll = scroller.current;
    if (!scroll || turns.length < 2) return;
    const questions = Array.from(scroll.querySelectorAll<HTMLElement>('[data-chat-question]'));
    targets.current = questions;
    const update = () => {
      if (!scroll.clientHeight) return;
      const line = scroll.getBoundingClientRect().top + Math.min(scroll.clientHeight / 3, 92);
      const bottom = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 2;
      let low = 0, high = questions.length;
      while (low < high) {
        const mid = (low + high) >>> 1;
        if (questions[mid]!.getBoundingClientRect().top <= line) low = mid + 1;
        else high = mid;
      }
      setActive(bottom ? questions.length - 1 : Math.max(0, low - 1));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(scroll);
    if (scroll.firstElementChild) observer.observe(scroll.firstElementChild);
    scroll.addEventListener('scroll', update, { passive: true });
    return () => {
      scroll.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, [messages, scroller, turns.length]);

  useLayoutEffect(() => {
    const nav = rail.current;
    const mark = nav?.children[active];
    if (!nav || !mark || nav.matches(':hover, :focus-within')) return;
    const delta = mark.getBoundingClientRect().top - nav.getBoundingClientRect().top;
    if (delta < 0 || delta + mark.clientHeight > nav.clientHeight) nav.scrollTop += delta - nav.clientHeight / 2;
  }, [active]);

  if (turns.length < 2) return null;
  const title = (turn: AgentChatMessage) => turn.text.trim() || 'Picture';
  const show = (index: number, button: HTMLElement) => {
    const target = targets.current[index];
    const scroll = scroller.current;
    if (!target || !scroll) return;
    const top = button.getBoundingClientRect().top + button.clientHeight / 2 - scroll.getBoundingClientRect().top;
    const reply = target.nextElementSibling?.querySelector<HTMLElement>('.chat-bubble.is-agent');
    const answer = reply?.innerText.slice(0, 480).replace(/\s+/g, ' ') ?? (turns[index]?.cancelled ? 'Cancelled' : '');
    setPreview({ index, top, answer });
  };
  const jump = (index: number) => {
    setPreview(undefined);
    const scroll = scroller.current;
    const target = targets.current[index];
    if (!scroll || !target) return;
    const top = scroll.scrollTop + target.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 16;
    scroll.scrollTo({ top, behavior: reducedMotion() ? 'auto' : 'smooth' });
  };

  return (
    <>
      <nav className="chat-chapters" aria-label="Conversation chapters" ref={rail}
        onMouseLeave={() => setPreview(undefined)} onBlur={() => setPreview(undefined)} onScroll={e => {
          const focused = e.currentTarget.querySelector<HTMLButtonElement>(':focus-visible');
          if (focused && preview) show(preview.index, focused);
          else setPreview(undefined);
        }}>
        {turns.map((turn, index) => (
          <button type="button" key={turn.id} aria-label={`Jump to question ${index + 1}, ${title(turn).slice(0, 120)}`}
            aria-describedby={preview?.index === index ? tooltip : undefined}
            aria-current={index === active ? 'location' : undefined} tabIndex={index === active ? 0 : -1}
            onMouseEnter={e => show(index, e.currentTarget)} onFocus={e => show(index, e.currentTarget)}
            onClick={() => jump(index)}
            onKeyDown={e => {
              if (e.key === 'Escape' && preview) {
                e.stopPropagation();
                setPreview(undefined);
                return;
              }
              const next = e.key === 'ArrowUp' ? index - 1 : e.key === 'ArrowDown' ? index + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? turns.length - 1 : undefined;
              if (next === undefined) return;
              e.preventDefault();
              (rail.current?.children[next] as HTMLElement | undefined)?.focus();
            }}
          />
        ))}
      </nav>
      {preview && turns[preview.index] && (
        <div className="chapter-preview" id={tooltip} role="tooltip" style={{ top: `clamp(54px, ${preview.top}px, 100% - 54px)` }}>
          <b>{title(turns[preview.index]!)}</b>
          {preview.answer && <span>{preview.answer}</span>}
        </div>
      )}
    </>
  );
}
