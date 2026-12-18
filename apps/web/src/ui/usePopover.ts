// Menus and popovers: close on a click outside or Esc; Esc puts focus back on the button that opened it.
// `floating`: the menu itself when it's rendered elsewhere (a portal), so clicks in it aren't "outside".

import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { growFrom } from '../motion.ts';
import { dialogOpen } from './Modal.tsx';

/**
 * A menu's keys, as the menu role promises: opening it moves focus to its first item, Up, Down, Home and End move through
 * its items, and Down on the closed menu's button opens it.
 */
export function useMenuKeys(box: RefObject<HTMLElement | null>, open: boolean, setOpen: (open: boolean) => void) {
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // A submenu's rows are its own (Submenu.tsx)
    const items = () =>
      [...el.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)')].filter((i) => {
        const sub = i.parentElement?.closest('[data-submenu]');
        return !sub || !el.contains(sub) || sub === el;
      });
    if (open) items()[0]?.focus();
    const key = (e: KeyboardEvent) => {
      if (!open) {
        if (e.key === 'ArrowDown' && e.target instanceof Element && e.target.closest('[aria-haspopup="menu"]')) {
          e.preventDefault();
          setOpen(true);
        }
        return;
      }
      const list = items();
      if (!list.length || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const at = list.indexOf(document.activeElement as HTMLElement);
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : e.key === 'ArrowDown' ? (at + 1) % list.length : (at - 1 + list.length) % list.length;
      list[next]!.focus();
    };
    el.addEventListener('keydown', key);
    return () => el.removeEventListener('keydown', key);
  }, [box, open, setOpen]);
}

/** A picker's list or a row inside a popover takes Esc first: only it closes. */
export const escIsInside = (e: KeyboardEvent) => !!document.querySelector('.pk-float') || !!(e.target as Element | null)?.closest?.('[data-esc-own]');

export interface PopoverOptions {
  /** Esc puts focus back on the button that opened it (default). A detail popover leaves focus where it is. */
  refocus?: boolean;
  /** It grows from where it was opened (default; motion.ts `growFrom`). */
  grow?: boolean;
}

export function usePopover<T extends HTMLElement = HTMLDivElement>(open: boolean, setOpen: (open: boolean) => void, floating?: RefObject<HTMLElement | null>, options: PopoverOptions = {}) {
  const box = useRef<T>(null);
  const close = useRef(setOpen);
  close.current = setOpen;
  const { refocus = true, grow = true } = options;
  useLayoutEffect(() => {
    if (!open || !grow) return;
    const own = box.current;
    const menu = floating?.current ?? (own?.matches('.menu, .popover') ? own : own?.querySelector<HTMLElement>(':scope > .menu, :scope > .popover, :scope > [role="menu"]'));
    growFrom(menu, document.activeElement);
  }, [open, grow, floating]);
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !floating?.current?.contains(t)) close.current(false);
    };
    // Captured first, so the canvas behind doesn't also take the Esc
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || escIsInside(e)) return;
      const owner = box.current?.closest('dialog[open]');
      if (dialogOpen() && (!owner || !(e.target instanceof Element) || e.target.closest('dialog') !== owner)) return;
      if (owner) e.preventDefault();
      e.stopPropagation();
      close.current(false);
      if (!refocus) return;
      const back = opener && box.current?.contains(opener) ? opener : box.current?.querySelector<HTMLElement>('[aria-expanded], button');
      back?.focus();
    };
    // One floating at screen size can't follow what it belongs to when the canvas moves under it
    const wheel = (e: WheelEvent) => {
      const t = e.target as Node;
      if (floating && !box.current?.contains(t) && !floating.current?.contains(t)) close.current(false);
    };
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key, true);
    window.addEventListener('wheel', wheel, { passive: true, capture: true });
    return () => {
      window.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('wheel', wheel, true);
    };
  }, [open, floating, refocus]);
  return box;
}
