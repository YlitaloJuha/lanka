// A row in a menu that opens another menu beside it: on hover, a click, Enter, Space or →; ← or Esc closes it again.
// The pointer may cross other rows diagonally on its way there (the safe triangle between it and the submenu's near edge).

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { growFrom } from '../motion.ts';

type Point = { x: number; y: number };

/** Inside the triangle a, b, c (by the signs of the three cross products). */
export function inTriangle(p: Point, a: Point, b: Point, c: Point) {
  const side = (u: Point, v: Point) => (v.x - u.x) * (p.y - u.y) - (v.y - u.y) * (p.x - u.x);
  const s1 = side(a, b);
  const s2 = side(b, c);
  const s3 = side(c, a);
  return (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0);
}

/** The pointer resting in the triangle this long closes it: it isn't heading there after all. */
const AIM_MS = 400;

export function Submenu({ icon, label, children }: { icon?: ReactNode; label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const focusFirst = useRef(false);
  const stopAim = useRef<() => void>(undefined);

  const items = () => [...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
  const close = (refocus: boolean) => {
    stopAim.current?.();
    setOpen(false);
    if (refocus) row.current?.focus();
  };

  useLayoutEffect(() => {
    const el = menu.current;
    if (!open || !el) return;
    el.classList.toggle('is-left', el.getBoundingClientRect().right > window.innerWidth - 8);
    growFrom(el, row.current);
    if (focusFirst.current) items()[0]?.focus();
    focusFirst.current = false;
  }, [open]);

  // Its own keys, before the parent menu's (`useMenuKeys` listens on the parent's element)
  useEffect(() => {
    const el = menu.current;
    if (!open || !el) return;
    const key = (e: KeyboardEvent) => {
      const list = items();
      const at = list.indexOf(document.activeElement as HTMLElement);
      const go = (i: number) => list[(i + list.length) % list.length]?.focus();
      if (e.key === 'ArrowDown') go(at + 1);
      else if (e.key === 'ArrowUp') go(at - 1);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(list.length - 1);
      else if (e.key === 'ArrowLeft' || e.key === 'Escape') close(true);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    el.addEventListener('keydown', key);
    return () => el.removeEventListener('keydown', key);
  }, [open]);

  useEffect(() => () => stopAim.current?.(), []);

  /** The pointer left the row: keep the submenu while it moves toward it. */
  const aim = (from: Point) => {
    stopAim.current?.();
    const sub = menu.current?.getBoundingClientRect();
    if (!sub) return setOpen(false);
    let apex = from;
    const near = sub.left >= from.x ? sub.left : sub.right;
    let timer = setTimeout(() => close(false), AIM_MS);
    const move = (e: PointerEvent) => {
      const p = { x: e.clientX, y: e.clientY };
      if (wrap.current?.contains(e.target as Node)) return stop();
      if (!inTriangle(p, apex, { x: near, y: sub.top - 4 }, { x: near, y: sub.bottom + 4 })) return close(false);
      apex = p;
      clearTimeout(timer);
      timer = setTimeout(() => close(false), AIM_MS);
    };
    const stop = () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', move, true);
      stopAim.current = undefined;
    };
    window.addEventListener('pointermove', move, true);
    stopAim.current = stop;
  };

  return (
    <div
      className="lk-sub"
      ref={wrap}
      onPointerEnter={(e) => {
        if (e.pointerType !== 'mouse') return;
        stopAim.current?.();
        setOpen(true);
      }}
      onPointerLeave={(e) => e.pointerType === 'mouse' && open && aim({ x: e.clientX, y: e.clientY })}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null) && e.relatedTarget) close(false);
      }}
    >
      <button
        ref={row}
        type="button"
        role="menuitem"
        className={`lk-sub-row${open ? ' is-open' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          // Enter or Space: into the submenu
          focusFirst.current = e.detail === 0;
          setOpen(true);
          if (open && focusFirst.current) items()[0]?.focus();
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowRight') return;
          e.preventDefault();
          focusFirst.current = true;
          if (open) items()[0]?.focus();
          else setOpen(true);
        }}
      >
        {icon} {label}
        <ChevronRight size={14} className="lk-sub-chevron" aria-hidden />
      </button>
      {open && (
        <div ref={menu} className="menu lk-submenu" role="menu" aria-label={label} data-submenu data-esc-own>
          {children}
        </div>
      )}
    </div>
  );
}
